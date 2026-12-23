import React, { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { calculateBonusDeductions } from '../lib/payrollEngine';
import { extractPrefectureCodeFromAddress } from '../lib/socialInsurance';
import { 
  Gift, CheckCircle2, Save, Send, RotateCcw, 
  Printer, Plus, Trash2, Eye, Users, Award,
  ChevronDown, Lock, Unlock, Settings as SettingsIcon, Check, X,
  Building2, Download, FileSpreadsheet
} from 'lucide-react';
import {
  generateZenginFixedLength,
  generateZenginCsv,
  generateAccountingJournalCsv,
  type AccountingSoftwareFormat,
  type ZenginTransferRow
} from '../lib/payrollExports';
import type { ZenginCompanySettings } from '../lib/payrollEngine';

export interface BonusBaseSalaryConfig {
  include_base: boolean; // 基本給（常時 true）
  include_position: boolean; // 役職手当
  include_qualification: boolean; // 資格手当
  include_housing: boolean; // 住宅手当
  include_family: boolean; // 家族手当
}

const defaultBonusBaseConfig: BonusBaseSalaryConfig = {
  include_base: true,
  include_position: false,
  include_qualification: false,
  include_housing: false,
  include_family: false
};

export interface BonusEmployeeRecord {
  user_id: string;
  user_name: string;
  department: string;
  position_name?: string;
  base_salary: number; // 算定基準給与（大元マスタSSOT）
  multiplier: number; // 査定月数（例: 1.5）
  adjustment_amount: number; // 加算/調整額
  bonus_gross: number; // 総支給額
  health_insurance: number; // 健康保険料
  nursing_insurance: number; // 介護保険料
  welfare_pension: number; // 厚生年金保険料
  employment_insurance: number; // 雇用保険料
  social_insurance_total: number; // 社保計
  income_tax: number; // 源泉所得税
  deduction_total: number; // 控除合計
  net_pay: number; // 差引手取額
  memo?: string; // 考課・支給備考
  employment_type?: string; // 雇用形態 (full-time | part-time | contract 等)
  salary_type?: string; // 給与体系 (monthly | hourly | daily)
}

export interface BonusCampaign {
  id: string;
  tenant_id: string;
  title: string; // 例: 2026年度 夏季賞与
  bonus_type: 'summer' | 'winter' | 'fiscal_end' | 'special';
  payment_date: string; // 支給日 (YYYY-MM-DD)
  assessment_period: string; // 算定対象期間 (例: 2025/10/01 〜 2026/03/31)
  status: 'draft' | 'published'; // 下書き or 確定・公開中
  records: BonusEmployeeRecord[];
  base_allowance_config?: BonusBaseSalaryConfig;
  created_at: string;
  updated_at: string;
}

interface BonusManagementProps {
  tenantId: string;
}

export const BonusManagement: React.FC<BonusManagementProps> = ({ tenantId }) => {
  const [campaigns, setCampaigns] = useState<BonusCampaign[]>([]);
  const [activeCampaignId, setActiveCampaignId] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string>('');
  const [previewEmployee, setPreviewEmployee] = useState<BonusEmployeeRecord | null>(null);
  const [companyName, setCompanyName] = useState<string>('');
  const [companySealUrl, setCompanySealUrl] = useState<string>('');
  const [companyPrefectureCode, setCompanyPrefectureCode] = useState<string>('13');
  const [zenginSettings, setZenginSettings] = useState<Partial<ZenginCompanySettings>>({});
  const [bonusJournalFormat, setBonusJournalFormat] = useState<AccountingSoftwareFormat>('mf');

  // 一括倍率・金額入力用のState
  const [fullTimeMultiplier, setFullTimeMultiplier] = useState<string>('2.0'); // 正社員: 基本給の◯ヶ月分
  const [partTimeAmount, setPartTimeAmount] = useState<string>('50000'); // パート・アルバイト: 一律◯◯円
  const [showNewCampaignModal, setShowNewCampaignModal] = useState<boolean>(false);
  const [newCampaignTitle, setNewCampaignTitle] = useState<string>('');
  const [newCampaignType, setNewCampaignType] = useState<'summer' | 'winter' | 'fiscal_end' | 'special'>('summer');
  const [newPaymentDate, setNewPaymentDate] = useState<string>('');
  const [newPeriod, setNewPeriod] = useState<string>('');

  // 算定基準（手当算入）設定モーダル用のState
  const [showBaseConfigModal, setShowBaseConfigModal] = useState<boolean>(false);

  // 🛡️ 各社員の給与プロファイル（社保加入・扶養人数・生年月日）および前月給与キャッシュ
  const [payrollProfilesMap, setPayrollProfilesMap] = useState<Map<string, any>>(new Map());
  const [latestPayslipsMap, setLatestPayslipsMap] = useState<Map<string, any>>(new Map());
  const [baseConfig, setBaseConfig] = useState<BonusBaseSalaryConfig>(defaultBonusBaseConfig);

  // 1. 初期ロード（データ復元 & 社員一覧取得）
  useEffect(() => {
    loadBonusData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  const loadBonusData = async () => {
    setIsLoading(true);
    try {
      // 会社基本情報の取得
      const { data: tData } = await supabase.from('tenants').select('*').eq('id', tenantId).maybeSingle();
      if (tData) {
        if (tData.name) setCompanyName(tData.name);
        if (tData.company_seal_url) setCompanySealUrl(tData.company_seal_url);
        const pref = tData.prefecture_code || (tData.address ? extractPrefectureCodeFromAddress(tData.address) : '13');
        if (pref) setCompanyPrefectureCode(pref);
        if (tData.payroll_common_settings?.zengin_settings) {
          setZenginSettings(tData.payroll_common_settings.zengin_settings);
        }
      }
      try {
        const { data: pSet } = await supabase.from('payroll_settings').select('zengin_settings').eq('tenant_id', tenantId).maybeSingle();
        if (pSet?.zengin_settings) setZenginSettings(pSet.zengin_settings);
      } catch {}

      // LocalStorageから会社社印フォールバック（自社キー限定）
      const sealStored = tenantId ? localStorage.getItem(`company_seal_image_${tenantId}`) : null;
      if (sealStored) setCompanySealUrl(sealStored);

      // 全従業員の取得（SSOT大元マスタ連携）
      const { data: usersData } = await supabase
        .from('users')
        .select('id, name, department, role, employment_type')
        .eq('tenant_id', tenantId);

      // 労務・入社手続きマスタ
      const { data: onboardingData } = await supabase
        .from('employee_onboarding_profiles')
        .select('user_id, base_salary, salary_type')
        .eq('tenant_id', tenantId);

      // 給与基本マスタ（employee_payroll_profiles: 最新改定基本給のSSOT）
      const { data: payrollProfilesData } = await supabase
        .from('employee_payroll_profiles')
        .select('*')
        .eq('tenant_id', tenantId);

      // 月給明細（payslips: 実際に計算・支給された基本給）
      const { data: payslipsData } = await supabase
        .from('payslips')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('year_month', { ascending: false });

      // LocalStorage 給与プロファイルバックアップ
      let localPayrollProfiles: Record<string, any> = {};
      try {
        const rawLocal = localStorage.getItem(`payroll_profiles_${tenantId}`);
        if (rawLocal) localPayrollProfiles = JSON.parse(rawLocal);
      } catch {}

      const obMap: Record<string, any> = {};
      (onboardingData || []).forEach(p => {
        if (p.user_id) obMap[p.user_id] = p;
      });

      const payMap = new Map((payrollProfilesData || []).map(p => [p.user_id, p]));
      const slipMap = new Map((payslipsData || []).map(s => [s.user_id, s]));
      setPayrollProfilesMap(payMap);
      setLatestPayslipsMap(slipMap);

      // 従業員の最新基本給（算定基準給）を多層SSOTで完全解決する関数
      const resolveEmployeeBaseSalary = (userId: string) => {
        const pay = payMap.get(userId);
        const onb = obMap[userId];
        const slip = slipMap.get(userId);
        const lp = localPayrollProfiles[userId];
        let lm: any = {};
        try {
          const raw = localStorage.getItem(`employee_master_backup_${userId}`);
          if (raw) lm = JSON.parse(raw);
        } catch {}

        return Number(pay?.base_salary) || 
               Number(lp?.base_salary) || 
               Number(onb?.base_salary) || 
               Number(slip?.base_salary) || 
               Number(lm?.base_salary) || 
               0;
      };

      // 保存済み賞与キャンペーンの読み込み（LocalStorage ＆ Supabase DB SSOTマージ）
      const localKey = `mf_bonus_campaigns_${tenantId}`;
      let localCampaigns: BonusCampaign[] = [];
      try {
        const localRaw = localStorage.getItem(localKey);
        if (localRaw) {
          localCampaigns = JSON.parse(localRaw);
        }
      } catch (e) {
        console.warn('LocalStorage bonus parse error:', e);
      }

      // DBの tenants.work_calendar_settings.bonus_campaigns（または bonus_records_data）から取得
      let dbCampaigns: BonusCampaign[] = [];
      if (tData?.work_calendar_settings?.bonus_campaigns && Array.isArray(tData.work_calendar_settings.bonus_campaigns)) {
        dbCampaigns = tData.work_calendar_settings.bonus_campaigns;
      } else if (tData?.bonus_records_data && Array.isArray(tData.bonus_records_data)) {
        dbCampaigns = tData.bonus_records_data;
      }

      // IDごとに updated_at が新しい方を優先してマージ（別PC・スタッフスマホとの完全同期）
      const campaignMap = new Map<string, BonusCampaign>();
      localCampaigns.forEach(c => {
        if (c && c.id) campaignMap.set(c.id, c);
      });
      dbCampaigns.forEach(c => {
        if (c && c.id) {
          const existing = campaignMap.get(c.id);
          if (!existing || (c.updated_at && (!existing.updated_at || c.updated_at >= existing.updated_at))) {
            campaignMap.set(c.id, c);
          }
        }
      });

      let loadedCampaigns: BonusCampaign[] = Array.from(campaignMap.values());
      if (loadedCampaigns.length > 0 && tenantId) {
        try {
          // supabase.from('tenants') の work_calendar_settings.bonus_campaigns から取得・マージ済みの最新キャッシュを更新
          localStorage.setItem(localKey, JSON.stringify(loadedCampaigns));
        } catch { /* ignore */ }
      }

      // 初回でキャンペーンが1件もない場合、デフォルトの夏季賞与キャンペーンを雛形生成
      if (loadedCampaigns.length === 0) {
        const currentYear = new Date().getFullYear();
        const initialRecords: BonusEmployeeRecord[] = (usersData || []).map(u => {
          const profile = obMap[u.id] || {};
          let localMaster: any = {};
          try {
            const raw = localStorage.getItem(`employee_master_backup_${u.id}`);
            if (raw) localMaster = JSON.parse(raw);
          } catch {}

          const baseSalary = resolveEmployeeBaseSalary(u.id);
          const empType = profile.employment_type || u.employment_type || localMaster.employment_type || 
            (profile.salary_type === 'hourly' || localMaster.salary_type === 'hourly' ? 'part-time' : 'full-time');
          const salaryType = profile.salary_type || localMaster.salary_type || (empType === 'part-time' ? 'hourly' : 'monthly');
          const isPartTime = empType === 'part-time' || salaryType === 'hourly';

          // 正社員は2.0ヶ月分、パートは一律50,000円を標準初期値
          const mult = isPartTime ? (baseSalary > 0 ? parseFloat((50000 / baseSalary).toFixed(2)) : 0) : 2.0;
          const gross = isPartTime ? 50000 : Math.round(baseSalary * mult);
          const payProf: any = payMap.get(u.id);
          const slip: any = slipMap.get(u.id);
          let lastMonthTaxBase = 0;
          if (slip) {
            const earnings = Number(slip.total_earnings || 0);
            const soc = Number(
              (slip.health_insurance || 0) +
              (slip.nursing_insurance || 0) +
              (slip.pension_insurance || 0) +
              (slip.employment_insurance || 0)
            );
            lastMonthTaxBase = Math.max(0, earnings - soc);
          }
          const deductions = calculateBonusDeductions({
            bonusGross: gross,
            lastMonthTaxBase,
            dependentsCount: (payProf?.dependents_count || 0) + ((payProf?.has_spouse || profile?.has_spouse) ? 1 : 0),
            birthDate: payProf?.birth_date || profile.birth_date || localMaster.birth_date,
            targetDate: `${currentYear}-07-10`,
            prefectureCode: payProf?.prefecture_code || (tData?.prefecture_code || (tData?.address ? extractPrefectureCodeFromAddress(tData.address) : '13')),
            isHealthEnabled: payProf?.health_insurance_enabled !== false,
            isPensionEnabled: payProf?.pension_insurance_enabled !== false,
            isEmploymentEnabled: payProf?.employment_insurance_enabled !== false,
            isExecutive: payProf?.salary_type === 'monthly' && (payProf?.role === 'admin' || u.role === 'admin')
          });

          return {
            user_id: u.id,
            user_name: u.name || '',
            department: profile.department || u.department || '',
            position_name: profile.position_name || '',
            base_salary: baseSalary,
            multiplier: mult,
            adjustment_amount: 0,
            bonus_gross: gross,
            health_insurance: deductions.healthInsurance,
            nursing_insurance: deductions.nursingInsurance,
            welfare_pension: deductions.welfarePension,
            employment_insurance: deductions.employmentInsurance,
            social_insurance_total: deductions.socialInsuranceTotal,
            income_tax: deductions.incomeTax,
            deduction_total: deductions.deductionTotal,
            net_pay: deductions.netPay,
            memo: isPartTime ? 'パート一律支給' : '業績査定標準',
            employment_type: empType,
            salary_type: salaryType
          };
        });

        const initialCampaign: BonusCampaign = {
          id: `bonus_${currentYear}_summer`,
          tenant_id: tenantId,
          title: `${currentYear}年度（令和${currentYear - 2018}年）夏季賞与`,
          bonus_type: 'summer',
          payment_date: `${currentYear}-07-10`,
          assessment_period: `${currentYear - 1}/10/01 〜 ${currentYear}/03/31`,
          status: 'draft',
          records: initialRecords,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };

        loadedCampaigns = [initialCampaign];
        // 初回テンプレート生成（確定・保存時に supabase.from('tenants') work_calendar_settings へ永続化）
        localStorage.setItem(localKey, JSON.stringify(loadedCampaigns));
      } else {
        // 既存キャンペーンに対して、新規追加された社員の補完および基準給0の自動救済・補正
        const activeUsers = usersData || [];
        loadedCampaigns = loadedCampaigns.map(camp => {
          const existingUserIds = new Set(camp.records.map(r => r.user_id));
          const missingUsers = activeUsers.filter(u => !existingUserIds.has(u.id));
          
          // 既存レコードに employment_type / salary_type を補完し、base_salaryが0なら最新マスタから自動解決
          const updatedExistingRecords = camp.records.map(r => {
            const profile = obMap[r.user_id] || {};
            const u = activeUsers.find(user => user.id === r.user_id);
            let localMaster: any = {};
            try {
              const raw = localStorage.getItem(`employee_master_backup_${r.user_id}`);
              if (raw) localMaster = JSON.parse(raw);
            } catch {}

            const empType = r.employment_type || profile.employment_type || u?.employment_type || localMaster.employment_type || 
              (profile.salary_type === 'hourly' || localMaster.salary_type === 'hourly' ? 'part-time' : 'full-time');
            const salType = r.salary_type || profile.salary_type || localMaster.salary_type || (empType === 'part-time' ? 'hourly' : 'monthly');

            const masterBase = resolveEmployeeBaseSalary(r.user_id);
            // 算定基準給が0、または未設定の場合は最新マスタから自動補完
            const effectiveBase = r.base_salary > 0 ? r.base_salary : masterBase;
            const mult = r.multiplier > 0 ? r.multiplier : (empType === 'part-time' ? 0 : 2.0);

            // 基準給が0から復元された場合は賞与額面・控除・手取りを即座に再計算
            if (r.base_salary === 0 && effectiveBase > 0) {
              const recalc = recalculateRecord(r.user_id, effectiveBase, mult, r.adjustment_amount || 0);
              return {
                ...r,
                employment_type: empType,
                salary_type: salType,
                base_salary: effectiveBase,
                multiplier: mult,
                ...recalc
              };
            }

            return {
              ...r,
              employment_type: empType,
              salary_type: salType,
              base_salary: effectiveBase
            };
          });

          if (missingUsers.length > 0) {
            const addedRecords: BonusEmployeeRecord[] = missingUsers.map(u => {
              const profile = obMap[u.id] || {};
              let localMaster: any = {};
              try {
                const raw = localStorage.getItem(`employee_master_backup_${u.id}`);
                if (raw) localMaster = JSON.parse(raw);
              } catch {}

              const baseSalary = resolveEmployeeBaseSalary(u.id);
              const empType = profile.employment_type || u.employment_type || localMaster.employment_type || 
                (profile.salary_type === 'hourly' || localMaster.salary_type === 'hourly' ? 'part-time' : 'full-time');
              const salaryType = profile.salary_type || localMaster.salary_type || (empType === 'part-time' ? 'hourly' : 'monthly');
              const isPartTime = empType === 'part-time' || salaryType === 'hourly';

              const mult = isPartTime ? (baseSalary > 0 ? parseFloat((50000 / baseSalary).toFixed(2)) : 0) : 2.0;
              const gross = isPartTime ? 50000 : Math.round(baseSalary * mult);
              const payProf: any = payMap.get(u.id);
              const slip: any = slipMap.get(u.id);
              let lastMonthTaxBase = 0;
              if (slip) {
                const earnings = Number(slip.total_earnings || 0);
                const soc = Number(
                  (slip.health_insurance || 0) +
                  (slip.nursing_insurance || 0) +
                  (slip.pension_insurance || 0) +
                  (slip.employment_insurance || 0)
                );
                lastMonthTaxBase = Math.max(0, earnings - soc);
              }
              const deductions = calculateBonusDeductions({
                bonusGross: gross,
                lastMonthTaxBase,
                dependentsCount: (payProf?.dependents_count || 0) + ((payProf?.has_spouse || profile?.has_spouse) ? 1 : 0),
                birthDate: payProf?.birth_date || profile.birth_date || localMaster.birth_date,
                targetDate: camp.payment_date,
                prefectureCode: payProf?.prefecture_code || (tData?.prefecture_code || (tData?.address ? extractPrefectureCodeFromAddress(tData.address) : '13')),
                isHealthEnabled: payProf?.health_insurance_enabled !== false,
                isPensionEnabled: payProf?.pension_insurance_enabled !== false,
                isEmploymentEnabled: payProf?.employment_insurance_enabled !== false,
                isExecutive: payProf?.salary_type === 'monthly' && (payProf?.role === 'admin' || u.role === 'admin')
              });

              return {
                user_id: u.id,
                user_name: u.name || '',
                department: profile.department || u.department || '',
                position_name: profile.position_name || '',
                base_salary: baseSalary,
                multiplier: mult,
                adjustment_amount: 0,
                bonus_gross: gross,
                health_insurance: deductions.healthInsurance,
                nursing_insurance: deductions.nursingInsurance,
                welfare_pension: deductions.welfarePension,
                employment_insurance: deductions.employmentInsurance,
                social_insurance_total: deductions.socialInsuranceTotal,
                income_tax: deductions.incomeTax,
                deduction_total: deductions.deductionTotal,
                net_pay: deductions.netPay,
                memo: isPartTime ? 'パート一律支給' : '',
                employment_type: empType,
                salary_type: salaryType
              };
            });
            return { ...camp, records: [...updatedExistingRecords, ...addedRecords] };
          }
          return { ...camp, records: updatedExistingRecords };
        });
      }

      setCampaigns(loadedCampaigns);
      if (loadedCampaigns.length > 0) {
        setActiveCampaignId(loadedCampaigns[0].id);
      }
    } catch (err: any) {
      console.error('Error loading bonus data:', err);
    } finally {
      setIsLoading(false);
    }
  };

  // 2. 現在選択中のキャンペーン
  const currentCampaign = campaigns.find(c => c.id === activeCampaignId) || campaigns[0];

  // 選択中キャンペーンの手当算入設定を同期
  useEffect(() => {
    if (currentCampaign?.base_allowance_config) {
      setBaseConfig(currentCampaign.base_allowance_config);
    } else {
      setBaseConfig(defaultBonusBaseConfig);
    }
  }, [activeCampaignId, campaigns, currentCampaign?.base_allowance_config]);

  // 手当算入ルールの要約テキストヘルパー
  const getBaseConfigSummary = (cfg?: BonusBaseSalaryConfig) => {
    const active = cfg || defaultBonusBaseConfig;
    const items = ['基本給'];
    if (active.include_position) items.push('役職');
    if (active.include_qualification) items.push('資格');
    if (active.include_housing) items.push('住宅');
    if (active.include_family) items.push('家族');
    return items.join('＋');
  };

  // 3. レコードの金額・控除自動再計算ヘルパー（国税庁告示 ＆ 社会保険法完全準拠）
  const recalculateRecord = (
    userId: string,
    baseSalary: number, 
    multiplier: number, 
    adjustment: number
  ): Partial<BonusEmployeeRecord> => {
    const gross = Math.max(0, Math.round(baseSalary * multiplier) + adjustment);
    const profile = payrollProfilesMap.get(userId);
    const lastPayslip = latestPayslipsMap.get(userId);

    let lastMonthTaxBase = 0;
    if (lastPayslip) {
      const earnings = Number(lastPayslip.total_earnings || 0);
      const soc = Number(
        (lastPayslip.health_insurance || 0) +
        (lastPayslip.nursing_insurance || 0) +
        (lastPayslip.pension_insurance || 0) +
        (lastPayslip.employment_insurance || 0)
      );
      lastMonthTaxBase = Math.max(0, earnings - soc);
    }

    const prefCode = profile?.prefecture_code || companyPrefectureCode || '13';
    const deductions = calculateBonusDeductions({
      bonusGross: gross,
      lastMonthTaxBase,
      dependentsCount: (profile?.dependents_count || 0) + (profile?.has_spouse ? 1 : 0),
      birthDate: profile?.birth_date,
      targetDate: currentCampaign?.payment_date,
      prefectureCode: prefCode,
      isHealthEnabled: profile?.health_insurance_enabled !== false,
      isPensionEnabled: profile?.pension_insurance_enabled !== false,
      isEmploymentEnabled: profile?.employment_insurance_enabled !== false,
      isExecutive: profile?.salary_type === 'monthly' && (profile?.role === 'admin' || profile?.department?.includes('役員'))
    });

    return {
      base_salary: baseSalary,
      multiplier,
      adjustment_amount: adjustment,
      bonus_gross: gross,
      health_insurance: deductions.healthInsurance,
      nursing_insurance: deductions.nursingInsurance,
      welfare_pension: deductions.welfarePension,
      employment_insurance: deductions.employmentInsurance,
      social_insurance_total: deductions.socialInsuranceTotal,
      income_tax: deductions.incomeTax,
      deduction_total: deductions.deductionTotal,
      net_pay: deductions.netPay
    };
  };

  // 4. 社員レコード変更ハンドラー
  const handleRecordChange = (userId: string, field: 'multiplier' | 'adjustment_amount' | 'memo' | 'bonus_gross' | 'base_salary', value: any) => {
    if (!currentCampaign) return;

    const updatedRecords = currentCampaign.records.map(rec => {
      if (rec.user_id !== userId) return rec;

      if (field === 'base_salary') {
        // 算定基準給を直接手入力・変更した場合
        const newBase = parseInt(value, 10) || 0;
        const recalc = recalculateRecord(rec.user_id, newBase, rec.multiplier, rec.adjustment_amount);
        return { ...rec, ...recalc, base_salary: newBase };
      } else if (field === 'multiplier') {
        const num = parseFloat(value) || 0;
        const recalc = recalculateRecord(rec.user_id, rec.base_salary, num, rec.adjustment_amount);
        return { ...rec, ...recalc };
      } else if (field === 'adjustment_amount') {
        const num = parseInt(value, 10) || 0;
        const recalc = recalculateRecord(rec.user_id, rec.base_salary, rec.multiplier, num);
        return { ...rec, ...recalc };
      } else if (field === 'bonus_gross') {
        // 額面を直接指定した場合（月数を自動逆算 ＆ 法定控除計算）
        const gross = parseInt(value, 10) || 0;
        const mult = rec.base_salary > 0 ? parseFloat((gross / rec.base_salary).toFixed(2)) : 0;
        const profile = payrollProfilesMap.get(rec.user_id);
        const lastPayslip = latestPayslipsMap.get(rec.user_id);
        let lastMonthTaxBase = 0;
        if (lastPayslip) {
          const earnings = Number(lastPayslip.total_earnings || 0);
          const soc = Number(
            (lastPayslip.health_insurance || 0) +
            (lastPayslip.nursing_insurance || 0) +
            (lastPayslip.pension_insurance || 0) +
            (lastPayslip.employment_insurance || 0)
          );
          lastMonthTaxBase = Math.max(0, earnings - soc);
        }
        const prefCode = profile?.prefecture_code || companyPrefectureCode || '13';
        const deductions = calculateBonusDeductions({
          bonusGross: gross,
          lastMonthTaxBase,
          dependentsCount: (profile?.dependents_count || 0) + (profile?.has_spouse ? 1 : 0),
          birthDate: profile?.birth_date,
          targetDate: currentCampaign?.payment_date,
          prefectureCode: prefCode,
          isHealthEnabled: profile?.health_insurance_enabled !== false,
          isPensionEnabled: profile?.pension_insurance_enabled !== false,
          isEmploymentEnabled: profile?.employment_insurance_enabled !== false,
          isExecutive: profile?.salary_type === 'monthly' && (profile?.role === 'admin' || profile?.department?.includes('役員'))
        });
        return {
          ...rec,
          bonus_gross: gross,
          multiplier: mult,
          adjustment_amount: 0,
          health_insurance: deductions.healthInsurance,
          nursing_insurance: deductions.nursingInsurance,
          welfare_pension: deductions.welfarePension,
          employment_insurance: deductions.employmentInsurance,
          social_insurance_total: deductions.socialInsuranceTotal,
          income_tax: deductions.incomeTax,
          deduction_total: deductions.deductionTotal,
          net_pay: deductions.netPay
        };
      } else if (field === 'memo') {
        return { ...rec, memo: value };
      }
      return rec;
    });

    const updatedCampaigns = campaigns.map(c => 
      c.id === currentCampaign.id ? { ...c, records: updatedRecords, updated_at: new Date().toISOString() } : c
    );
    setCampaigns(updatedCampaigns);
  };

  // ⚙️ 算定基準（手当算入）ルールの適用 ＆ 全社員一括再計算
  const handleApplyBaseAllowanceConfig = async (configToApply: BonusBaseSalaryConfig) => {
    if (!currentCampaign) return;
    setIsLoading(true);
    try {
      // 最新マスタ再取得（手当含む）
      const { data: payData } = await supabase.from('employee_payroll_profiles').select('*').eq('tenant_id', tenantId);
      const { data: onbData } = await supabase.from('employee_onboarding_profiles').select('*').eq('tenant_id', tenantId);
      const { data: slipData } = await supabase.from('payslips').select('*').eq('tenant_id', tenantId).order('year_month', { ascending: false });

      let localPayProfiles: Record<string, any> = {};
      try {
        const raw = localStorage.getItem(`payroll_profiles_${tenantId}`);
        if (raw) localPayProfiles = JSON.parse(raw);
      } catch {}

      const payMap = new Map((payData || []).map(p => [p.user_id, p]));
      const onbMap = new Map((onbData || []).map(p => [p.user_id, p]));
      const slipMap = new Map((slipData || []).map(s => [s.user_id, s]));

      const updatedRecords = currentCampaign.records.map(rec => {
        const p = payMap.get(rec.user_id);
        const o = onbMap.get(rec.user_id);
        const s = slipMap.get(rec.user_id);
        const lp = localPayProfiles[rec.user_id];
        let lm: any = {};
        try {
          const raw = localStorage.getItem(`employee_master_backup_${rec.user_id}`);
          if (raw) lm = JSON.parse(raw);
        } catch {}

        // 基本給
        const base = Number(p?.base_salary) || Number(lp?.base_salary) || Number(o?.base_salary) || Number(s?.base_salary) || Number(lm?.base_salary) || 0;
        // 役職手当
        const pos = configToApply.include_position ? (Number(p?.position_allowance) || Number(lp?.position_allowance) || Number(o?.position_allowance) || Number(lm?.position_allowance) || 0) : 0;
        // 資格手当
        const qual = configToApply.include_qualification ? (Number(p?.qualification_allowance) || Number(lp?.qualification_allowance) || Number(o?.qualification_allowance) || Number(lm?.qualification_allowance) || 0) : 0;
        // 住宅手当
        const house = configToApply.include_housing ? (Number(p?.housing_allowance) || Number(lp?.housing_allowance) || Number(o?.housing_allowance) || Number(lm?.housing_allowance) || 0) : 0;
        // 家族手当
        const fam = configToApply.include_family ? (Number(p?.family_allowance) || Number(lp?.family_allowance) || Number(o?.family_allowance) || Number(lm?.family_allowance) || 0) : 0;

        const totalBase = base + pos + qual + house + fam;
        const recalc = recalculateRecord(rec.user_id, totalBase, rec.multiplier, rec.adjustment_amount);

        return {
          ...rec,
          base_salary: totalBase,
          ...recalc
        };
      });

      const updatedCampaigns = campaigns.map(c => 
        c.id === currentCampaign.id ? { 
          ...c, 
          records: updatedRecords, 
          base_allowance_config: configToApply,
          updated_at: new Date().toISOString() 
        } : c
      );

      setCampaigns(updatedCampaigns);
      await saveCampaignsData(updatedCampaigns);
      setShowBaseConfigModal(false);
      showNotice('⚙️ 算定基準（手当算入ルール）を保存し、全社員の算定基準給および賞与額を再計算しました！');
    } catch (err: any) {
      console.error(err);
      alert('手当算入ルール反映エラー: ' + err.message);
    } finally {
      setIsLoading(false);
    }
  };

  // 🔄 大元給与マスタ（SSOT）から全社員の最新基本給を一括再取得・同期
  const handleSyncBaseSalaryFromMaster = async () => {
    if (!currentCampaign) return;
    if (!confirm('大元給与マスタ（標準基本給・各種手当）の最新データを再取得し、現在の算定基準ルールに従って全社員の算定基準給および賞与額を一括再同期しますか？')) return;

    setIsLoading(true);
    try {
      // 最新マスタ再取得
      const { data: payData } = await supabase.from('employee_payroll_profiles').select('*').eq('tenant_id', tenantId);
      const { data: onbData } = await supabase.from('employee_onboarding_profiles').select('*').eq('tenant_id', tenantId);
      const { data: slipData } = await supabase.from('payslips').select('*').eq('tenant_id', tenantId).order('year_month', { ascending: false });
      
      let localPayProfiles: Record<string, any> = {};
      try {
        const raw = localStorage.getItem(`payroll_profiles_${tenantId}`);
        if (raw) localPayProfiles = JSON.parse(raw);
      } catch {}

      const payMap = new Map((payData || []).map(p => [p.user_id, p]));
      const onbMap = new Map((onbData || []).map(p => [p.user_id, p]));
      const slipMap = new Map((slipData || []).map(s => [s.user_id, s]));

      const cfg = currentCampaign.base_allowance_config || defaultBonusBaseConfig;

      const updatedRecords = currentCampaign.records.map(rec => {
        const p = payMap.get(rec.user_id);
        const o = onbMap.get(rec.user_id);
        const s = slipMap.get(rec.user_id);
        const lp = localPayProfiles[rec.user_id];
        let lm: any = {};
        try {
          const raw = localStorage.getItem(`employee_master_backup_${rec.user_id}`);
          if (raw) lm = JSON.parse(raw);
        } catch {}

        // 基本給
        const base = Number(p?.base_salary) || Number(lp?.base_salary) || Number(o?.base_salary) || Number(s?.base_salary) || Number(lm?.base_salary) || rec.base_salary || 0;
        // 手当加算
        const pos = cfg.include_position ? (Number(p?.position_allowance) || Number(lp?.position_allowance) || Number(o?.position_allowance) || Number(lm?.position_allowance) || 0) : 0;
        const qual = cfg.include_qualification ? (Number(p?.qualification_allowance) || Number(lp?.qualification_allowance) || Number(o?.qualification_allowance) || Number(lm?.qualification_allowance) || 0) : 0;
        const house = cfg.include_housing ? (Number(p?.housing_allowance) || Number(lp?.housing_allowance) || Number(o?.housing_allowance) || Number(lm?.housing_allowance) || 0) : 0;
        const fam = cfg.include_family ? (Number(p?.family_allowance) || Number(lp?.family_allowance) || Number(o?.family_allowance) || Number(lm?.family_allowance) || 0) : 0;

        const totalBase = base + pos + qual + house + fam;
        const recalc = recalculateRecord(rec.user_id, totalBase, rec.multiplier, rec.adjustment_amount);

        return {
          ...rec,
          base_salary: totalBase,
          ...recalc
        };
      });

      const updatedCampaigns = campaigns.map(c => 
        c.id === currentCampaign.id ? { ...c, records: updatedRecords, updated_at: new Date().toISOString() } : c
      );
      setCampaigns(updatedCampaigns);
      saveCampaignsData(updatedCampaigns);
      showNotice('🔄 大元給与マスタから最新の基準給・各種手当を同期し、賞与を再計算しました！');
    } catch (e: any) {
      console.error(e);
      alert('マスタ同期エラー: ' + e.message);
    } finally {
      setIsLoading(false);
    }
  };

  // 5-1. 【正社員のみ】一括査定倍率適用
  const handleApplyFullTimeMultiplier = () => {
    if (!currentCampaign) return;
    const mult = parseFloat(fullTimeMultiplier) || 0;
    if (mult <= 0) {
      alert('0より大きい査定倍率を入力してください。');
      return;
    }

    const updatedRecords = currentCampaign.records.map(rec => {
      const isPart = rec.employment_type === 'part-time' || rec.salary_type === 'hourly';
      if (isPart) return rec; // パート・アルバイトはスキップ
      const recalc = recalculateRecord(rec.user_id, rec.base_salary, mult, rec.adjustment_amount);
      return { ...rec, ...recalc };
    });

    const updatedCampaigns = campaigns.map(c => 
      c.id === currentCampaign.id ? { ...c, records: updatedRecords, updated_at: new Date().toISOString() } : c
    );
    setCampaigns(updatedCampaigns);
    showNotice(`👔 正社員に ${mult} ヶ月分を一括適用しました。`);
  };

  // 5-2. 【パート・アルバイトのみ】一括定額支給適用
  const handleApplyPartTimeAmount = () => {
    if (!currentCampaign) return;
    const amt = parseInt(partTimeAmount, 10) || 0;
    if (amt < 0) {
      alert('0円以上の金額を入力してください。');
      return;
    }

    const updatedRecords = currentCampaign.records.map(rec => {
      const isPart = rec.employment_type === 'part-time' || rec.salary_type === 'hourly';
      if (!isPart) return rec; // 正社員はスキップ
      const mult = rec.base_salary > 0 ? parseFloat((amt / rec.base_salary).toFixed(2)) : 0;
      const profile = payrollProfilesMap.get(rec.user_id);
      const lastPayslip = latestPayslipsMap.get(rec.user_id);
      let lastMonthTaxBase = 0;
      if (lastPayslip) {
        const earnings = Number(lastPayslip.total_earnings || 0);
        const soc = Number(
          (lastPayslip.health_insurance || 0) +
          (lastPayslip.nursing_insurance || 0) +
          (lastPayslip.pension_insurance || 0) +
          (lastPayslip.employment_insurance || 0)
        );
        lastMonthTaxBase = Math.max(0, earnings - soc);
      }
      const prefCode = profile?.prefecture_code || companyPrefectureCode || '13';
      const deductions = calculateBonusDeductions({
        bonusGross: amt,
        lastMonthTaxBase,
        dependentsCount: (profile?.dependents_count || 0) + (profile?.has_spouse ? 1 : 0),
        birthDate: profile?.birth_date,
        targetDate: currentCampaign?.payment_date,
        prefectureCode: prefCode,
        isHealthEnabled: profile?.health_insurance_enabled !== false,
        isPensionEnabled: profile?.pension_insurance_enabled !== false,
        isEmploymentEnabled: profile?.employment_insurance_enabled !== false,
        isExecutive: false
      });
      return {
        ...rec,
        bonus_gross: amt,
        multiplier: mult,
        adjustment_amount: 0,
        health_insurance: deductions.healthInsurance,
        nursing_insurance: deductions.nursingInsurance,
        welfare_pension: deductions.welfarePension,
        employment_insurance: deductions.employmentInsurance,
        social_insurance_total: deductions.socialInsuranceTotal,
        income_tax: deductions.incomeTax,
        deduction_total: deductions.deductionTotal,
        net_pay: deductions.netPay,
        memo: 'パート一律支給'
      };
    });

    const updatedCampaigns = campaigns.map(c => 
      c.id === currentCampaign.id ? { ...c, records: updatedRecords, updated_at: new Date().toISOString() } : c
    );
    setCampaigns(updatedCampaigns);
    showNotice(`🕒 パート・アルバイトに一律 ¥${amt.toLocaleString()} を一括適用しました。`);
  };

  // 5-3. 【一括全自動算定】正社員○ヶ月 ＆ パート一律○万を同時にまとめて全員へ反映！
  const handleApplyAutoBonusByEmploymentType = () => {
    if (!currentCampaign) return;
    const mult = parseFloat(fullTimeMultiplier) || 2.0;
    const amt = parseInt(partTimeAmount, 10) || 50000;

    const updatedRecords = currentCampaign.records.map(rec => {
      const isPart = rec.employment_type === 'part-time' || rec.salary_type === 'hourly';
      if (isPart) {
        const m = rec.base_salary > 0 ? parseFloat((amt / rec.base_salary).toFixed(2)) : 0;
        const profile = payrollProfilesMap.get(rec.user_id);
        const lastPayslip = latestPayslipsMap.get(rec.user_id);
        let lastMonthTaxBase = 0;
        if (lastPayslip) {
          const earnings = Number(lastPayslip.total_earnings || 0);
          const soc = Number(
            (lastPayslip.health_insurance || 0) +
            (lastPayslip.nursing_insurance || 0) +
            (lastPayslip.pension_insurance || 0) +
            (lastPayslip.employment_insurance || 0)
          );
          lastMonthTaxBase = Math.max(0, earnings - soc);
        }
        const prefCode = profile?.prefecture_code || companyPrefectureCode || '13';
        const deductions = calculateBonusDeductions({
          bonusGross: amt,
          lastMonthTaxBase,
          dependentsCount: (profile?.dependents_count || 0) + (profile?.has_spouse ? 1 : 0),
          birthDate: profile?.birth_date,
          targetDate: currentCampaign?.payment_date,
          prefectureCode: prefCode,
          isHealthEnabled: profile?.health_insurance_enabled !== false,
          isPensionEnabled: profile?.pension_insurance_enabled !== false,
          isEmploymentEnabled: profile?.employment_insurance_enabled !== false,
          isExecutive: false
        });
        return {
          ...rec,
          bonus_gross: amt,
          multiplier: m,
          adjustment_amount: 0,
          health_insurance: deductions.healthInsurance,
          nursing_insurance: deductions.nursingInsurance,
          welfare_pension: deductions.welfarePension,
          employment_insurance: deductions.employmentInsurance,
          social_insurance_total: deductions.socialInsuranceTotal,
          income_tax: deductions.incomeTax,
          deduction_total: deductions.deductionTotal,
          net_pay: deductions.netPay,
          memo: 'パート一律支給'
        };
      } else {
        const recalc = recalculateRecord(rec.user_id, rec.base_salary, mult, rec.adjustment_amount);
        return { ...rec, ...recalc };
      }
    });

    const updatedCampaigns = campaigns.map(c => 
      c.id === currentCampaign.id ? { ...c, records: updatedRecords, updated_at: new Date().toISOString() } : c
    );
    setCampaigns(updatedCampaigns);
    showNotice(`⚡ 雇用形態別にまとめて一括算定しました（正社員: ${mult}ヶ月 / パート: ¥${amt.toLocaleString()}）`);
  };

  // 6. 保存処理（LocalStorage & Supabase DB 二重永続化）
  const saveCampaignsData = async (targetCampaigns: BonusCampaign[]) => {
    setIsSaving(true);
    try {
      const localKey = `mf_bonus_campaigns_${tenantId}`;
      localStorage.setItem(localKey, JSON.stringify(targetCampaigns));

      // Supabase tenantsテーブルの work_calendar_settings (JSONB) 内に bonus_campaigns として永続化
      if (tenantId) {
        try {
          const { data: currentTenant } = await supabase.from('tenants').select('work_calendar_settings').eq('id', tenantId).maybeSingle();

          const currentCalSettings = (currentTenant?.work_calendar_settings && typeof currentTenant.work_calendar_settings === 'object')
            ? currentTenant.work_calendar_settings
            : {};

          const updatedCalSettings = {
            ...currentCalSettings,
            bonus_campaigns: targetCampaigns
          };

          const { error: dbErr } = await supabase
            .from('tenants')
            .update({ 
              work_calendar_settings: updatedCalSettings,
              updated_at: new Date().toISOString() 
            })
            .eq('id', tenantId);

          if (dbErr) {
            console.warn('DB tenant bonus_campaigns update warning:', dbErr.message);
          }
        } catch (e) {
          console.warn('DB tenant update error (non-fatal):', e);
        }
      }

      setCampaigns(targetCampaigns);
      showNotice('賞与計算データをデータベースへ正常に保存しました！');
    } catch (err) {
      console.error('Save error:', err);
      alert('保存中にエラーが発生しました。');
    } finally {
      setIsSaving(false);
    }
  };

  const showNotice = (msg: string) => {
    setSaveSuccessMsg(msg);
    setTimeout(() => setSaveSuccessMsg(''), 4000);
  };

  // 7. 賞与確定・公開（全社員マイページへ反映）
  const handlePublishBonus = async () => {
    if (!currentCampaign) return;
    if (!confirm(`【${currentCampaign.title}】を確定し、全社員へ公開しますか？\n\n公開すると、従業員マイページの「🎁 賞与明細書」に実データとして即座に反映され、本人が確認・印刷できるようになります。`)) {
      return;
    }

    const updatedCampaigns = campaigns.map(c => 
      c.id === currentCampaign.id ? { ...c, status: 'published' as const, updated_at: new Date().toISOString() } : c
    );
    await saveCampaignsData(updatedCampaigns);
    showNotice(`🎉 【${currentCampaign.title}】を確定・公開しました！全社員ポータルに反映されました。`);
  };

  // 8. 賞与確定解除（下書きに戻す）
  const handleUnpublishBonus = async () => {
    if (!currentCampaign) return;
    if (!confirm(`【${currentCampaign.title}】の確定を解除し、下書き状態に戻しますか？\n\n下書きに戻すと、従業員マイページからは一時的に非表示となり、管理者が金額や倍率を自由に再編集できるようになります。`)) {
      return;
    }

    const updatedCampaigns = campaigns.map(c => 
      c.id === currentCampaign.id ? { ...c, status: 'draft' as const, updated_at: new Date().toISOString() } : c
    );
    await saveCampaignsData(updatedCampaigns);
    showNotice(`🔄 【${currentCampaign.title}】の確定を解除し、下書きに戻しました。再編集が可能です。`);
  };

  // 9. 新規賞与キャンペーン作成
  const handleCreateNewCampaign = async () => {
    if (!newCampaignTitle.trim()) {
      alert('賞与の名称（例: 2026年度 冬季賞与）を入力してください。');
      return;
    }
    if (!newPaymentDate) {
      alert('支給日を選択してください。');
      return;
    }

    const currentYear = new Date().getFullYear();
    const newId = `bonus_${Date.now()}`;

    // 社員レコード初期化（直近の基本給SSOTを反映）
    const initialRecords: BonusEmployeeRecord[] = (currentCampaign?.records || []).map(r => {
      const mult = 1.5;
      const recalc = recalculateRecord(r.user_id, r.base_salary, mult, 0);
      return {
        ...r,
        ...recalc,
        memo: ''
      };
    });

    const newCamp: BonusCampaign = {
      id: newId,
      tenant_id: tenantId,
      title: newCampaignTitle,
      bonus_type: newCampaignType,
      payment_date: newPaymentDate,
      assessment_period: newPeriod || `${currentYear}/04/01 〜 ${currentYear}/09/30`,
      status: 'draft',
      records: initialRecords,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const updated = [...campaigns, newCamp];
    await saveCampaignsData(updated);
    setActiveCampaignId(newId);
    setShowNewCampaignModal(false);
    setNewCampaignTitle('');
    setNewPaymentDate('');
    setNewPeriod('');
    showNotice(`新規賞与回号【${newCamp.title}】を作成しました！`);
  };

  // 10. 賞与回号削除
  const handleDeleteCampaign = async (campId: string) => {
    if (campaigns.length <= 1) {
      alert('少なくとも1つの賞与回号が必要です。削除できません。');
      return;
    }
    const target = campaigns.find(c => c.id === campId);
    if (!target) return;
    if (!confirm(`賞与回号【${target.title}】を完全に削除しますか？この操作は取り消せません。`)) {
      return;
    }

    const updated = campaigns.filter(c => c.id !== campId);
    await saveCampaignsData(updated);
    setActiveCampaignId(updated[0].id);
    showNotice(`賞与回号【${target.title}】を削除しました。`);
  };

  // 11. 全社合計値集計
  const totals = (currentCampaign?.records || []).reduce((acc, rec) => {
    acc.gross += rec.bonus_gross;
    acc.social += rec.social_insurance_total;
    acc.tax += rec.income_tax;
    acc.net += rec.net_pay;
    return acc;
  }, { gross: 0, social: 0, tax: 0, net: 0 });

  // 12. 賞与 全銀FB固定長(.txt) / 全銀CSV / 会計仕訳CSV 出力
  const downloadBonusBlob = (filename: string, content: string, mime = 'text/csv;charset=utf-8;') => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const buildBonusZenginRows = (): ZenginTransferRow[] => {
    if (!currentCampaign) return [];
    return currentCampaign.records.map(r => {
      const prof: any = payrollProfilesMap.get(r.user_id) || {};
      let lm: any = {};
      try {
        const raw = localStorage.getItem(`employee_master_backup_${r.user_id}`);
        if (raw) lm = JSON.parse(raw);
      } catch {}
      return {
        employeeCode: prof.employee_code || String(r.user_id || '').slice(0, 8),
        employeeName: r.user_name || '従業員',
        bankCode: prof.bank_code || lm.bank_code || '',
        bankName: prof.bank_name || lm.bank_name || '',
        branchCode: prof.branch_code || lm.branch_code || '',
        branchName: prof.branch_name || lm.branch_name || '',
        accountType: prof.account_type || lm.account_type || 'ordinary',
        accountNumber: prof.account_number || lm.account_number || '',
        accountHolder: prof.account_holder || lm.account_holder || r.user_name || '',
        amount: Number(r.net_pay || 0)
      };
    });
  };

  const handleExportBonusZenginTxt = () => {
    if (!currentCampaign || currentCampaign.records.length === 0) return alert('賞与データがありません。');
    const content = generateZenginFixedLength(zenginSettings, currentCampaign.payment_date, buildBonusZenginRows(), '12');
    downloadBonusBlob(`全銀FB賞与振込_${currentCampaign.payment_date}.txt`, content, 'text/plain;charset=utf-8;');
  };

  const handleExportBonusZenginCsv = () => {
    if (!currentCampaign || currentCampaign.records.length === 0) return alert('賞与データがありません。');
    const content = generateZenginCsv(buildBonusZenginRows());
    downloadBonusBlob(`全銀CSV賞与振込_${currentCampaign.payment_date}.csv`, content);
  };

  const handleExportBonusJournalCsv = () => {
    if (!currentCampaign || currentCampaign.records.length === 0) return alert('賞与データがありません。');
    const recs = currentCampaign.records;
    const totalHealthAndNursing = recs.reduce((s, r) => s + Number(r.health_insurance || 0) + Number(r.nursing_insurance || 0), 0);
    const totalPension = recs.reduce((s, r) => s + Number(r.welfare_pension || 0), 0);
    const totalEmployment = recs.reduce((s, r) => s + Number(r.employment_insurance || 0), 0);
    const ym = (currentCampaign.payment_date || '').slice(0, 7) || `${new Date().getFullYear()}-07`;
    const content = generateAccountingJournalCsv(bonusJournalFormat, {
      yearMonth: ym,
      paymentDate: currentCampaign.payment_date,
      totalSalaryTaxable: totals.gross,
      totalCommuting: 0,
      totalHealthAndNursing,
      totalPension,
      totalEmployment,
      totalIncomeTax: totals.tax,
      totalResidentTax: 0,
      totalOtherDeductions: 0,
      totalNetPay: totals.net,
      isBonus: true,
      customTitle: currentCampaign.title
    });
    const labelMap: Record<AccountingSoftwareFormat, string> = {
      mf: 'マネーフォワード',
      freee: 'freee会計',
      yayoi: '弥生会計'
    };
    downloadBonusBlob(`賞与仕訳_${labelMap[bonusJournalFormat]}_${currentCampaign.payment_date}.csv`, content);
  };

  if (isLoading) {
    return (
      <div className="bg-white rounded-3xl p-16 flex flex-col items-center justify-center border border-slate-200 shadow-sm">
        <div className="w-10 h-10 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin"></div>
        <p className="mt-4 text-xs font-black text-slate-500">賞与計算データを読み込み中...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 🌟 成功通知トースト */}
      {saveSuccessMsg && (
        <div className="bg-emerald-600 text-white px-5 py-3.5 rounded-2xl shadow-xl flex items-center justify-between text-xs font-black animate-fade-in sticky top-20 z-40">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-200" />
            <span>{saveSuccessMsg}</span>
          </div>
          <span className="text-[10px] text-emerald-200 bg-emerald-700/50 px-2 py-0.5 rounded-full">自動同期完了</span>
        </div>
      )}

      {/* 🧭 上部コントロールバー：賞与回号選択 ＆ 新規作成 ＆ ステータス */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex items-center gap-4">
          <div className="w-13 h-13 rounded-2xl bg-gradient-to-tr from-amber-500 via-orange-500 to-rose-500 text-white flex items-center justify-center shadow-lg shadow-orange-500/20">
            <Gift className="w-7 h-7" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-black text-slate-900 tracking-tight">賞与計算・査定 ＆ 明細発行</h1>
              {currentCampaign?.status === 'published' ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-black bg-emerald-50 text-emerald-700 border border-emerald-300 px-2.5 py-0.5 rounded-full shadow-2xs">
                  <Lock className="w-3 h-3 text-emerald-600" />
                  確定・公開中（マイページ閲覧可）
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-black bg-amber-50 text-amber-800 border border-amber-300 px-2.5 py-0.5 rounded-full shadow-2xs">
                  <Unlock className="w-3 h-3 text-amber-600" />
                  編集中（下書き）
                </span>
              )}
            </div>
            <p className="text-xs font-bold text-slate-500 mt-1 flex items-center gap-2">
              <span>夏季・冬季・決算賞与の査定月数・額面算定 ＆ 社会保険・源泉所得税自動控除</span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* 回号セレクター */}
          <div className="relative">
            <select
              value={activeCampaignId}
              onChange={(e) => setActiveCampaignId(e.target.value)}
              className="appearance-none bg-slate-50 hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-black rounded-2xl pl-4 pr-9 py-2.5 focus:outline-hidden focus:ring-2 focus:ring-emerald-500 transition cursor-pointer"
            >
              {campaigns.map(c => (
                <option key={c.id} value={c.id}>
                  {c.title}（支給日: {c.payment_date}）[{c.status === 'published' ? '公開中' : '下書き'}]
                </option>
              ))}
            </select>
            <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 top-3 pointer-events-none" />
          </div>

          {/* 回号削除ボタン（2つ以上ある場合のみ） */}
          {campaigns.length > 1 && currentCampaign && (
            <button
              onClick={() => handleDeleteCampaign(currentCampaign.id)}
              className="p-2.5 bg-slate-100 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-2xl transition cursor-pointer"
              title="この賞与回号を削除"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}

          {/* 新規回号作成ボタン */}
          <button
            onClick={() => setShowNewCampaignModal(true)}
            className="flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black px-3.5 py-2.5 rounded-2xl transition cursor-pointer"
          >
            <Plus className="w-4 h-4 text-emerald-600" />
            新規賞与回号
          </button>

          {/* 印刷 */}
          <button
            onClick={() => window.print()}
            className="flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-black px-4 py-2.5 rounded-2xl shadow-sm transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4 text-amber-300" />
            支給一覧表を印刷
          </button>

          {/* 🏦 賞与 全銀FB & 会計仕訳CSV */}
          <button
            type="button"
            onClick={handleExportBonusZenginTxt}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold px-3.5 py-2.5 rounded-2xl shadow-2xs transition cursor-pointer whitespace-nowrap shrink-0"
            title="銀行振込用の120バイト全銀固定長ファイル（種別12:賞与振込）を出力"
          >
            <Building2 className="w-4 h-4 text-cyan-300" />
            <span>全銀FB(.txt)</span>
          </button>
          <button
            type="button"
            onClick={handleExportBonusZenginCsv}
            className="flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-3 py-2.5 rounded-2xl transition cursor-pointer whitespace-nowrap shrink-0"
            title="ネットバンキング一括振込用CSVを出力"
          >
            <Download className="w-4 h-4" />
            <span>全銀CSV</span>
          </button>
          <div className="flex items-center bg-emerald-50 border border-emerald-200 rounded-2xl p-0.5 shrink-0 print:hidden">
            <select
              value={bonusJournalFormat}
              onChange={e => setBonusJournalFormat(e.target.value as AccountingSoftwareFormat)}
              className="bg-transparent text-emerald-900 font-bold text-xs px-2.5 py-1.5 focus:outline-none cursor-pointer"
            >
              <option value="mf">MF賞与仕訳</option>
              <option value="freee">freee賞与仕訳</option>
              <option value="yayoi">弥生賞与仕訳</option>
            </select>
            <button
              type="button"
              onClick={handleExportBonusJournalCsv}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl transition flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>仕訳CSV</span>
            </button>
          </div>
        </div>
      </div>

      {/* 📊 賞与支給サマリーカード（4分割メトリクス） */}
      {currentCampaign && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-gradient-to-br from-slate-900 to-slate-800 text-white p-5 rounded-3xl shadow-sm relative overflow-hidden">
            <div className="text-[10px] font-black text-amber-400 tracking-wider uppercase">全社総支給額</div>
            <div className="text-2xl font-black mt-1 font-mono tracking-tight">¥{totals.gross.toLocaleString()}</div>
            <div className="text-[11px] font-bold text-slate-400 mt-2 flex items-center justify-between">
              <span>対象社員: {currentCampaign.records.length} 名</span>
              <span>平均: ¥{currentCampaign.records.length > 0 ? Math.round(totals.gross / currentCampaign.records.length).toLocaleString() : 0}</span>
            </div>
          </div>

          <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm">
            <div className="text-[10px] font-black text-rose-500 tracking-wider uppercase">社会保険料 控除計</div>
            <div className="text-2xl font-black mt-1 font-mono text-slate-900 tracking-tight">¥{totals.social.toLocaleString()}</div>
            <div className="text-[11px] font-bold text-slate-400 mt-2 flex items-center justify-between">
              <span>健保・厚年・雇保</span>
              <span className="text-rose-600 font-bold">折半後天引き</span>
            </div>
          </div>

          <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm">
            <div className="text-[10px] font-black text-indigo-500 tracking-wider uppercase">源泉所得税 控除計</div>
            <div className="text-2xl font-black mt-1 font-mono text-slate-900 tracking-tight">¥{totals.tax.toLocaleString()}</div>
            <div className="text-[11px] font-bold text-slate-400 mt-2 flex items-center justify-between">
              <span>国税納付分</span>
              <span className="text-indigo-600 font-bold">税額表連動</span>
            </div>
          </div>

          <div className="bg-gradient-to-br from-emerald-600 to-teal-700 text-white p-5 rounded-3xl shadow-md shadow-emerald-600/20">
            <div className="text-[10px] font-black text-emerald-200 tracking-wider uppercase">全社差引振込額（純支給）</div>
            <div className="text-2xl font-black mt-1 font-mono tracking-tight">¥{totals.net.toLocaleString()}</div>
            <div className="text-[11px] font-bold text-emerald-100 mt-2 flex items-center justify-between">
              <span>支給日: {currentCampaign.payment_date}</span>
              <span className="bg-white/20 px-2 py-0.5 rounded-full text-[10px]">口座振込計</span>
            </div>
          </div>
        </div>
      )}

      {/* ⚡ 操作アクションバー：雇用形態別スマート一括算定 ＆ 下書き保存 ＆ 確定・確定解除 */}
      {currentCampaign && (
        <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            {/* 雇用形態別スマート算定コントロール */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5 text-xs font-black text-slate-800">
                <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shadow-xs">
                  <Award className="w-4 h-4" />
                </div>
                <div>
                  <span className="block font-black text-slate-900">スマート一括算定</span>
                  <span className="text-[10px] text-slate-400 font-bold">雇用形態別の支給基準をワンクリック反映</span>
                </div>
              </div>

              {/* 正社員設定 */}
              <div className="flex items-center gap-1.5 bg-blue-50/70 border border-blue-200 px-3 py-1.5 rounded-2xl shadow-2xs">
                <span className="text-xs font-black text-blue-900 flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                  👔 正社員:
                </span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={fullTimeMultiplier}
                  onChange={(e) => setFullTimeMultiplier(e.target.value)}
                  className="w-16 bg-white border border-blue-300 text-blue-950 text-xs font-black rounded-xl px-2 py-1 text-center focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                  placeholder="2.0"
                />
                <span className="text-xs font-bold text-blue-800">ヶ月分</span>
                <button
                  type="button"
                  onClick={handleApplyFullTimeMultiplier}
                  className="bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-black px-2.5 py-1 rounded-xl shadow-2xs transition cursor-pointer"
                  title="正社員のみに適用"
                >
                  正社員に適用
                </button>
              </div>

              {/* パート・アルバイト設定 */}
              <div className="flex items-center gap-1.5 bg-amber-50/70 border border-amber-200 px-3 py-1.5 rounded-2xl shadow-2xs">
                <span className="text-xs font-black text-amber-900 flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                  🕒 パート・バイト:
                </span>
                <span className="text-[11px] font-bold text-amber-800">一律</span>
                <input
                  type="number"
                  step="10000"
                  min="0"
                  value={partTimeAmount}
                  onChange={(e) => setPartTimeAmount(e.target.value)}
                  className="w-24 bg-white border border-amber-300 text-amber-950 text-xs font-black rounded-xl px-2 py-1 text-right font-mono focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
                  placeholder="50000"
                />
                <span className="text-xs font-bold text-amber-800">円</span>
                <button
                  type="button"
                  onClick={handleApplyPartTimeAmount}
                  className="bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-black px-2.5 py-1 rounded-xl shadow-2xs transition cursor-pointer"
                  title="パート・アルバイトのみに適用"
                >
                  パートに適用
                </button>
              </div>

              {/* ワンクリックまとめて全員自動算定ボタン */}
              <button
                type="button"
                onClick={handleApplyAutoBonusByEmploymentType}
                className="flex items-center gap-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-black px-4 py-2 rounded-2xl shadow-md shadow-emerald-600/20 transition cursor-pointer"
                title="正社員には指定月数、パートには一律定額をワンクリックで同時に全員へ反映します"
              >
                <Award className="w-4 h-4 text-amber-300" />
                ⚡ 雇用形態別にまとめて一括算定
              </button>

              {/* ⚙️ 算定基準（手当算入）設定ボタン */}
              <button
                type="button"
                onClick={() => {
                  setBaseConfig(currentCampaign.base_allowance_config || defaultBonusBaseConfig);
                  setShowBaseConfigModal(true);
                }}
                className="flex items-center gap-1.5 bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 text-xs font-black px-3.5 py-2 rounded-2xl shadow-2xs transition cursor-pointer"
                title="賞与算定基準額に含める手当（役職・資格・住宅・家族）を設定します"
              >
                <SettingsIcon className="w-4 h-4 text-purple-600" />
                <span>⚙️ 算定基準設定</span>
                <span className="text-[10px] bg-purple-200/70 text-purple-900 px-2 py-0.5 rounded-full font-bold">
                  {getBaseConfigSummary(currentCampaign.base_allowance_config)}
                </span>
              </button>
            </div>

            {/* 右側：下書き保存 ＆ 確定・公開 */}
            <div className="flex items-center gap-3 w-full xl:w-auto justify-end pt-2 xl:pt-0 border-t xl:border-t-0 border-slate-100">
              <button
                onClick={() => saveCampaignsData(campaigns)}
                disabled={isSaving}
                className="flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black border border-slate-300 px-4 py-2 rounded-2xl shadow-2xs transition cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4 text-slate-500" />
                {isSaving ? '保存中...' : '下書き保存'}
              </button>

              {currentCampaign.status === 'published' ? (
                <button
                  onClick={handleUnpublishBonus}
                  className="flex items-center gap-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-black px-4 py-2 rounded-2xl shadow-md shadow-amber-500/20 transition cursor-pointer"
                  title="確定を解除して下書き状態に戻し、再計算・編集可能にします"
                >
                  <RotateCcw className="w-4 h-4" />
                  確定解除（下書きへ戻す）
                </button>
              ) : (
                <button
                  onClick={handlePublishBonus}
                  className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black px-5 py-2 rounded-2xl shadow-md shadow-emerald-600/20 transition cursor-pointer"
                  title="賞与を確定し、全社員マイページの賞与明細へ反映・公開します"
                >
                  <Send className="w-4 h-4 text-emerald-200" />
                  賞与を確定して全社員へ公開
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 📋 社員別賞与算定テーブル */}
      {currentCampaign && (
        <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/50">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-slate-500" />
              <h2 className="text-sm font-black text-slate-800">
                {currentCampaign.title} 社員別査定・支給控除一覧
              </h2>
              <span className="text-xs font-bold text-slate-400">（全 {currentCampaign.records.length} 名）</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setBaseConfig(currentCampaign.base_allowance_config || defaultBonusBaseConfig);
                  setShowBaseConfigModal(true);
                }}
                className="flex items-center gap-1.5 bg-purple-50 hover:bg-purple-100 text-purple-700 text-xs font-black px-3 py-1.5 rounded-xl border border-purple-200 shadow-2xs transition cursor-pointer"
                title="賞与算定基準額に含める手当（役職・資格・住宅・家族）を設定します"
              >
                <SettingsIcon className="w-3.5 h-3.5 text-purple-600" />
                ⚙️ 算定手当設定
              </button>
              <button
                type="button"
                onClick={handleSyncBaseSalaryFromMaster}
                disabled={isLoading}
                className="flex items-center gap-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-black px-3 py-1.5 rounded-xl border border-indigo-200 shadow-2xs transition cursor-pointer"
                title="大元給与マスタ（雇用契約・基本給・各種手当）の最新データを再取得し、現在の算定手当設定に従って全社員の基準給を一括同期します"
              >
                <RotateCcw className="w-3.5 h-3.5 text-indigo-600" />
                🔄 給与マスタ同期
              </button>
              <div className="text-xs font-bold text-slate-500 ml-1">
                支給日: <span className="font-black text-slate-800">{currentCampaign.payment_date}</span> ｜ 
                対象期間: <span className="font-bold text-slate-600">{currentCampaign.assessment_period}</span>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100/75 border-b border-slate-200 text-slate-600 font-black">
                  <th className="py-3 px-4">社員名 / 所属</th>
                  <th className="py-3 px-3 text-right w-40">
                    <div>算定基準給</div>
                    <div className="text-[9px] font-bold text-purple-600">
                      [{getBaseConfigSummary(currentCampaign.base_allowance_config)}]
                    </div>
                    <span className="block text-[9px] font-normal text-slate-400">（直接編集可）</span>
                  </th>
                  <th className="py-3 px-3 text-center w-28">査定月数</th>
                  <th className="py-3 px-3 text-right w-28">調整手当</th>
                  <th className="py-3 px-3 text-right">額面総支給額</th>
                  <th className="py-3 px-3 text-right text-rose-700">社保控除計</th>
                  <th className="py-3 px-3 text-right text-indigo-700">源泉所得税</th>
                  <th className="py-3 px-3 text-right text-emerald-700 bg-emerald-50/50">差引手取額</th>
                  <th className="py-3 px-3">考課備考</th>
                  <th className="py-3 px-3 text-center">明細確認</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70">
                {currentCampaign.records.map((rec) => (
                  <tr key={rec.user_id} className="hover:bg-slate-50/80 transition">
                    {/* 社員名・部署・雇用区分バッジ */}
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <div className="font-black text-slate-900 text-sm">{rec.user_name}</div>
                        {rec.employment_type === 'part-time' || rec.salary_type === 'hourly' ? (
                          <span className="text-[9px] font-black bg-amber-100 text-amber-800 border border-amber-300 px-2 py-0.5 rounded-md">
                            パート
                          </span>
                        ) : rec.employment_type === 'contract' ? (
                          <span className="text-[9px] font-black bg-purple-100 text-purple-800 border border-purple-300 px-2 py-0.5 rounded-md">
                            契約
                          </span>
                        ) : (
                          <span className="text-[9px] font-black bg-blue-100 text-blue-800 border border-blue-300 px-2 py-0.5 rounded-md">
                            正社員
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] font-bold text-slate-400 mt-0.5">{rec.department || '未所属'}</div>
                    </td>

                    {/* 算定基準給与（大元マスタ連携 ＆ 直接手入力調整可能） */}
                    <td className="py-3 px-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <span className="text-slate-400 text-[10px] font-bold">¥</span>
                        <input
                          type="number"
                          step="10000"
                          min="0"
                          value={rec.base_salary}
                          onChange={(e) => handleRecordChange(rec.user_id, 'base_salary', e.target.value)}
                          className="w-28 text-right font-mono font-bold text-xs bg-slate-50 border border-slate-300 rounded-lg py-1 px-1.5 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden text-slate-800"
                          title="算定基準給（基本給）を直接変更できます。月数に応じた額面が即時自動計算されます"
                        />
                      </div>
                    </td>

                    {/* 査定月数入力 */}
                    <td className="py-3 px-3 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <input
                          type="number"
                          step="0.05"
                          min="0"
                          value={rec.multiplier}
                          onChange={(e) => handleRecordChange(rec.user_id, 'multiplier', e.target.value)}
                          className="w-16 text-center font-black text-xs bg-slate-50 border border-slate-300 rounded-lg py-1 px-1 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                        />
                        <span className="text-[11px] font-bold text-slate-400">ヶ月</span>
                      </div>
                    </td>

                    {/* 調整手当 */}
                    <td className="py-3 px-3 text-right">
                      <input
                        type="number"
                        step="1000"
                        value={rec.adjustment_amount}
                        onChange={(e) => handleRecordChange(rec.user_id, 'adjustment_amount', e.target.value)}
                        className="w-24 text-right font-mono text-xs bg-slate-50 border border-slate-300 rounded-lg py-1 px-1.5 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                      />
                    </td>

                    {/* 額面総支給額（直接編集可能・社保税金即時再計算） */}
                    <td className="py-3 px-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <span className="text-slate-400 text-[10px] font-bold">¥</span>
                        <input
                          type="number"
                          step="1000"
                          value={rec.bonus_gross}
                          onChange={(e) => handleRecordChange(rec.user_id, 'bonus_gross', e.target.value)}
                          className="w-28 text-right font-mono font-black text-xs bg-slate-50 border border-slate-300 rounded-lg py-1 px-1.5 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden text-slate-900"
                          title="額面を直接変更できます（社保・所得税・手取額が即時自動計算されます）"
                        />
                      </div>
                    </td>

                    {/* 社保控除計 */}
                    <td className="py-3 px-3 text-right font-mono text-rose-600 font-bold">
                      ¥{rec.social_insurance_total.toLocaleString()}
                      <div className="text-[9px] text-slate-400 font-normal">
                        健:¥{rec.health_insurance.toLocaleString()} 厚:¥{rec.welfare_pension.toLocaleString()}
                      </div>
                    </td>

                    {/* 源泉所得税 */}
                    <td className="py-3 px-3 text-right font-mono text-indigo-600 font-bold">
                      ¥{rec.income_tax.toLocaleString()}
                    </td>

                    {/* 差引手取額 */}
                    <td className="py-3 px-3 text-right font-mono font-black text-emerald-700 bg-emerald-50/50 text-sm">
                      ¥{rec.net_pay.toLocaleString()}
                    </td>

                    {/* 備考 */}
                    <td className="py-3 px-3">
                      <input
                        type="text"
                        value={rec.memo || ''}
                        onChange={(e) => handleRecordChange(rec.user_id, 'memo', e.target.value)}
                        placeholder="備考・査定理由"
                        className="w-full text-[11px] bg-slate-50 border border-slate-200 rounded-lg py-1 px-2 focus:bg-white focus:outline-hidden"
                      />
                    </td>

                    {/* 明細プレビュー */}
                    <td className="py-3 px-3 text-center">
                      <button
                        onClick={() => setPreviewEmployee(rec)}
                        className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition cursor-pointer"
                        title="賞与明細プレビュー"
                      >
                        <Eye className="w-4 h-4 text-indigo-600" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* フッター合計行 */}
          <div className="bg-slate-100/90 border-t border-slate-300 p-4 flex items-center justify-between text-xs font-black text-slate-800">
            <div className="flex items-center gap-2">
              <span className="text-slate-500">全社集計合計</span>
              <span className="bg-slate-200 px-2 py-0.5 rounded-full text-[10px] text-slate-700">対象 {currentCampaign.records.length} 名</span>
            </div>
            <div className="flex items-center gap-6 font-mono">
              <div>
                <span className="text-[10px] text-slate-400 mr-1.5">総支給額計:</span>
                <span className="text-sm">¥{totals.gross.toLocaleString()}</span>
              </div>
              <div>
                <span className="text-[10px] text-rose-500 mr-1.5">社保控除計:</span>
                <span className="text-sm text-rose-700">¥{totals.social.toLocaleString()}</span>
              </div>
              <div>
                <span className="text-[10px] text-indigo-500 mr-1.5">所得税計:</span>
                <span className="text-sm text-indigo-700">¥{totals.tax.toLocaleString()}</span>
              </div>
              <div className="bg-emerald-100 border border-emerald-300 px-3 py-1 rounded-xl text-emerald-900">
                <span className="text-[10px] text-emerald-700 mr-1.5">差引手取合計:</span>
                <span className="text-base font-black">¥{totals.net.toLocaleString()}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 🔍 個別賞与明細プレビューモーダル */}
      {previewEmployee && currentCampaign && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-8 shadow-2xl border border-slate-200 relative animate-scale-up">
            <div className="flex items-center justify-between border-b-2 border-slate-900 pb-3 mb-6">
              <div>
                <span className="text-[10px] font-black text-slate-400 tracking-widest uppercase">OFFICIAL BONUS STATEMENT</span>
                <h2 className="text-xl font-black text-slate-950">{currentCampaign.title} 明細書</h2>
              </div>
              <div className="text-right text-xs relative">
                <div className="font-black text-slate-900">{companyName}</div>
                <div className="text-slate-500 text-[10px]">支給日: {currentCampaign.payment_date}</div>
                {companySealUrl && (
                  <img
                    src={companySealUrl}
                    alt="社印"
                    className="absolute right-[-10px] top-[-10px] w-12 h-12 object-contain mix-blend-multiply opacity-80 pointer-events-none"
                  />
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 bg-slate-50 p-3 rounded-2xl border border-slate-200 mb-5 text-xs">
              <div><span className="text-slate-400 text-[10px]">氏名:</span> <span className="font-black text-sm">{previewEmployee.user_name} 殿</span></div>
              <div><span className="text-slate-400 text-[10px]">所属:</span> <span className="font-bold">{previewEmployee.department}</span></div>
              <div><span className="text-slate-400 text-[10px]">査定倍率:</span> <span className="font-black text-indigo-600">{previewEmployee.multiplier} ヶ月分</span></div>
            </div>

            <div className="grid grid-cols-2 gap-4 mb-6 text-xs">
              <div className="border border-slate-300 rounded-2xl overflow-hidden">
                <div className="bg-emerald-50 p-2.5 font-black text-emerald-950 border-b border-slate-300 flex justify-between">
                  <span>支給の部</span>
                  <span className="font-mono">金額</span>
                </div>
                <div className="p-3.5 space-y-2">
                  <div className="flex justify-between">
                    <span className="text-slate-600">算定基準給与</span>
                    <span className="font-mono">¥{previewEmployee.base_salary.toLocaleString()}</span>
                  </div>
                  {previewEmployee.adjustment_amount !== 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-600">調整手当</span>
                      <span className="font-mono">¥{previewEmployee.adjustment_amount.toLocaleString()}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold pt-1 border-t border-slate-200">
                    <span className="text-slate-800">賞与額面総支給額</span>
                    <span className="font-mono text-emerald-700">¥{previewEmployee.bonus_gross.toLocaleString()}</span>
                  </div>
                </div>
              </div>

              <div className="border border-slate-300 rounded-2xl overflow-hidden">
                <div className="bg-rose-50 p-2.5 font-black text-rose-950 border-b border-slate-300 flex justify-between">
                  <span>控除の部</span>
                  <span className="font-mono">金額</span>
                </div>
                <div className="p-3.5 space-y-1.5 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-slate-600">健康保険料</span>
                    <span className="font-mono">¥{previewEmployee.health_insurance.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">厚生年金保険料</span>
                    <span className="font-mono">¥{previewEmployee.welfare_pension.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">雇用保険料</span>
                    <span className="font-mono">¥{previewEmployee.employment_insurance.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">源泉所得税</span>
                    <span className="font-mono">¥{previewEmployee.income_tax.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between font-bold pt-1 border-t border-slate-200 text-xs">
                    <span className="text-slate-800">控除合計額</span>
                    <span className="font-mono text-rose-700">¥{previewEmployee.deduction_total.toLocaleString()}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="bg-emerald-50 border border-emerald-300 rounded-2xl p-4 flex items-center justify-between mb-6">
              <div>
                <span className="text-xs font-black text-emerald-950">差引支給額（振込手取額）</span>
                <div className="text-[10px] text-emerald-700 font-bold">指定給与口座へ振込</div>
              </div>
              <div className="text-2xl font-black font-mono text-emerald-900">
                ¥{previewEmployee.net_pay.toLocaleString()}
              </div>
            </div>

            <div className="flex items-center justify-between">
              <button
                onClick={() => window.print()}
                className="flex items-center gap-1.5 bg-slate-900 text-white text-xs font-black px-4 py-2.5 rounded-xl hover:bg-slate-800 transition cursor-pointer"
              >
                <Printer className="w-4 h-4 text-cyan-400" />
                印刷する
              </button>
              <button
                onClick={() => setPreviewEmployee(null)}
                className="bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black px-5 py-2.5 rounded-xl transition cursor-pointer"
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ➕ 新規賞与回号作成モーダル */}
      {showNewCampaignModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 animate-scale-up">
            <h3 className="text-lg font-black text-slate-900 flex items-center gap-2 mb-4">
              <Gift className="w-5 h-5 text-amber-500" />
              新規賞与回号の作成
            </h3>

            <div className="space-y-4 text-xs font-bold text-slate-700">
              <div>
                <label className="block text-slate-500 mb-1">賞与種別</label>
                <select
                  value={newCampaignType}
                  onChange={(e: any) => setNewCampaignType(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-xs font-black"
                >
                  <option value="summer">夏季賞与</option>
                  <option value="winter">冬季賞与</option>
                  <option value="fiscal_end">決算賞与</option>
                  <option value="special">特別一時金</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-500 mb-1">賞与タイトル・名称</label>
                <input
                  type="text"
                  value={newCampaignTitle}
                  onChange={(e) => setNewCampaignTitle(e.target.value)}
                  placeholder="例: 2026年度 冬季賞与"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-xs font-black"
                />
              </div>

              <div>
                <label className="block text-slate-500 mb-1">支給予定日</label>
                <input
                  type="date"
                  value={newPaymentDate}
                  onChange={(e) => setNewPaymentDate(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-xs font-black"
                />
              </div>

              <div>
                <label className="block text-slate-500 mb-1">算定評価対象期間</label>
                <input
                  type="text"
                  value={newPeriod}
                  onChange={(e) => setNewPeriod(e.target.value)}
                  placeholder="例: 2026/04/01 〜 2026/09/30"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-xs font-black"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 mt-6">
              <button
                onClick={() => setShowNewCampaignModal(false)}
                className="px-4 py-2 rounded-xl text-xs font-black text-slate-500 hover:bg-slate-100 transition cursor-pointer"
              >
                キャンセル
              </button>
              <button
                onClick={handleCreateNewCampaign}
                className="px-5 py-2 rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-700 text-white shadow-md transition cursor-pointer"
              >
                作成する
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ⚙️ 賞与算定基準（手当算入）設定モーダル */}
      {showBaseConfigModal && currentCampaign && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 animate-scale-up">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                <SettingsIcon className="w-5 h-5 text-purple-600" />
                賞与算定基準額の手当算入ルール設定
              </h3>
              <button
                type="button"
                onClick={() => setShowBaseConfigModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="py-4 space-y-4 text-xs font-bold text-slate-700">
              <div className="bg-purple-50/70 border border-purple-200 p-3.5 rounded-2xl text-purple-900 space-y-1">
                <div className="font-black text-[13px] flex items-center gap-1.5">
                  <span>💡 賞与の算定基準額（基本給 × ◯ヶ月分の基準）</span>
                </div>
                <p className="text-[11px] font-medium leading-relaxed text-purple-800">
                  賞与査定の計算ベースとなる「算定基準給」に含める手当を選択してください。<br />
                  保存すると、大元給与マスタ（SSOT）から全社員の最新手当額を自動合算し、賞与額面・控除・手取りを即座に再計算します。
                </p>
              </div>

              <div className="space-y-2.5">
                {/* 基本給（必須固定） */}
                <label className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-200 opacity-90 cursor-not-allowed">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={true}
                      disabled={true}
                      className="w-4 h-4 text-emerald-600 rounded cursor-not-allowed"
                    />
                    <div>
                      <div className="font-black text-slate-800 text-xs flex items-center gap-1.5">
                        <span>💵 基本給</span>
                        <span className="text-[10px] font-bold bg-slate-200 text-slate-700 px-2 py-0.2 rounded-full">必須・標準算入</span>
                      </div>
                      <div className="text-[10px] text-slate-500 font-medium">雇用契約または最新給与改定の基本給</div>
                    </div>
                  </div>
                  <Check className="w-4 h-4 text-emerald-600" />
                </label>

                {/* 役職手当 */}
                <label className="flex items-center justify-between p-3 rounded-2xl border border-slate-200 hover:bg-slate-50/80 cursor-pointer transition">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={baseConfig.include_position}
                      onChange={(e) => setBaseConfig({ ...baseConfig, include_position: e.target.checked })}
                      className="w-4 h-4 text-purple-600 rounded focus:ring-purple-500 cursor-pointer"
                    />
                    <div>
                      <div className="font-black text-slate-800 text-xs">🏢 役職手当</div>
                      <div className="text-[10px] text-slate-500 font-medium">管理職手当・役付手当を算定基準給に合算</div>
                    </div>
                  </div>
                  <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${baseConfig.include_position ? 'bg-purple-100 text-purple-800' : 'bg-slate-100 text-slate-500'}`}>
                    {baseConfig.include_position ? '算入する' : '算入しない'}
                  </span>
                </label>

                {/* 資格手当 */}
                <label className="flex items-center justify-between p-3 rounded-2xl border border-slate-200 hover:bg-slate-50/80 cursor-pointer transition">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={baseConfig.include_qualification}
                      onChange={(e) => setBaseConfig({ ...baseConfig, include_qualification: e.target.checked })}
                      className="w-4 h-4 text-purple-600 rounded focus:ring-purple-500 cursor-pointer"
                    />
                    <div>
                      <div className="font-black text-slate-800 text-xs">📜 資格手当</div>
                      <div className="text-[10px] text-slate-500 font-medium">国家資格・技能手当を算定基準給に合算</div>
                    </div>
                  </div>
                  <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${baseConfig.include_qualification ? 'bg-purple-100 text-purple-800' : 'bg-slate-100 text-slate-500'}`}>
                    {baseConfig.include_qualification ? '算入する' : '算入しない'}
                  </span>
                </label>

                {/* 住宅手当 */}
                <label className="flex items-center justify-between p-3 rounded-2xl border border-slate-200 hover:bg-slate-50/80 cursor-pointer transition">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={baseConfig.include_housing}
                      onChange={(e) => setBaseConfig({ ...baseConfig, include_housing: e.target.checked })}
                      className="w-4 h-4 text-purple-600 rounded focus:ring-purple-500 cursor-pointer"
                    />
                    <div>
                      <div className="font-black text-slate-800 text-xs">🏠 住宅手当</div>
                      <div className="text-[10px] text-slate-500 font-medium">住宅補助・家賃手当を算定基準給に合算</div>
                    </div>
                  </div>
                  <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${baseConfig.include_housing ? 'bg-purple-100 text-purple-800' : 'bg-slate-100 text-slate-500'}`}>
                    {baseConfig.include_housing ? '算入する' : '算入しない'}
                  </span>
                </label>

                {/* 家族手当 */}
                <label className="flex items-center justify-between p-3 rounded-2xl border border-slate-200 hover:bg-slate-50/80 cursor-pointer transition">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={baseConfig.include_family}
                      onChange={(e) => setBaseConfig({ ...baseConfig, include_family: e.target.checked })}
                      className="w-4 h-4 text-purple-600 rounded focus:ring-purple-500 cursor-pointer"
                    />
                    <div>
                      <div className="font-black text-slate-800 text-xs">👨‍👩‍👧 家族手当</div>
                      <div className="text-[10px] text-slate-500 font-medium">扶養手当・子ども手当を算定基準給に合算</div>
                    </div>
                  </div>
                  <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${baseConfig.include_family ? 'bg-purple-100 text-purple-800' : 'bg-slate-100 text-slate-500'}`}>
                    {baseConfig.include_family ? '算入する' : '算入しない'}
                  </span>
                </label>
              </div>

              <div className="text-[10px] text-slate-500 font-medium bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                ※社員ごとに個別の事情で基準給を微調整したい場合は、一覧テーブル上の「算定基準給」欄から直接金額を手入力することも可能です。
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowBaseConfigModal(false)}
                className="px-4 py-2.5 rounded-xl text-xs font-black text-slate-500 hover:bg-slate-100 transition cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={() => handleApplyBaseAllowanceConfig(baseConfig)}
                className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-black bg-purple-600 hover:bg-purple-700 text-white shadow-md shadow-purple-600/20 transition cursor-pointer"
              >
                <Save className="w-4 h-4 text-purple-200" />
                設定を保存して全社員に反映
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
