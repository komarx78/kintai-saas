import { supabase } from './supabase';

export interface CompanyCalendarPattern {
  id: string;
  name: string;
  is_default?: boolean;
  fixed_holidays: number[];
  national_holidays_enabled: boolean;
  winter_vacation_enabled: boolean;
  winter_vacation_start: string;
  winter_vacation_end: string;
  summer_vacation_enabled: boolean;
  summer_vacation_start: string;
  summer_vacation_end: string;
  custom_holidays: { date: string; name: string }[];
  individual_overrides: { [key: string]: boolean };
  annual_holidays_count: number;
  holiday_text_summary: string;
  description?: string;
}

export const DEFAULT_CALENDAR_PATTERNS: CompanyCalendarPattern[] = [
  {
    id: 'cal-default',
    name: '標準カレンダー（本社・営業）',
    is_default: true,
    fixed_holidays: [0, 6],
    national_holidays_enabled: true,
    winter_vacation_enabled: true,
    winter_vacation_start: '2026-12-29',
    winter_vacation_end: '2027-01-03',
    summer_vacation_enabled: true,
    summer_vacation_start: '2026-08-13',
    summer_vacation_end: '2026-08-16',
    custom_holidays: [],
    individual_overrides: {},
    annual_holidays_count: 125,
    holiday_text_summary: '完全週休2日制（土日・祝日）、年末年始休暇、夏季休暇（年間休日125日）',
    description: '本社・管理部門・営業職など土日祝休みの部署向け'
  },
  {
    id: 'cal-shift',
    name: '店舗・サービス（シフト制）',
    is_default: false,
    fixed_holidays: [],
    national_holidays_enabled: false,
    winter_vacation_enabled: false,
    winter_vacation_start: '2026-12-29',
    winter_vacation_end: '2027-01-03',
    summer_vacation_enabled: false,
    summer_vacation_start: '2026-08-13',
    summer_vacation_end: '2026-08-16',
    custom_holidays: [],
    individual_overrides: {},
    annual_holidays_count: 105,
    holiday_text_summary: '週休2日シフト制（月8〜9日公休）、有給休暇、特別休暇（年間休日105日）',
    description: '店舗運営・飲食・小売・サービス部門向け（年中無休・シフト制）'
  },
  {
    id: 'cal-factory',
    name: '製造・物流・現場（日祝・隔週土曜）',
    is_default: false,
    fixed_holidays: [0],
    national_holidays_enabled: true,
    winter_vacation_enabled: true,
    winter_vacation_start: '2026-12-29',
    winter_vacation_end: '2027-01-03',
    summer_vacation_enabled: true,
    summer_vacation_start: '2026-08-13',
    summer_vacation_end: '2026-08-16',
    custom_holidays: [],
    individual_overrides: {},
    annual_holidays_count: 100,
    holiday_text_summary: '日曜日、祝日、隔週土曜日（第2・第4土曜）、年末年始、夏季（年間休日100日）',
    description: '工場ライン・物流倉庫・配送・施工現場など隔週稼働の部門向け'
  }
];

export const getCalendarPatternsFromStorage = (tId?: string | null): CompanyCalendarPattern[] => {
  try {
    if (tId) {
      const raw = localStorage.getItem(`company_calendar_patterns_${tId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    }
  } catch (e) {
    console.warn('LocalStorage calendar patterns parse error:', e);
  }
  return DEFAULT_CALENDAR_PATTERNS;
};

export const saveCalendarPatternsToStorage = (tId: string | null, patterns: CompanyCalendarPattern[]) => {
  try {
    if (tId) {
      localStorage.setItem(`company_calendar_patterns_${tId}`, JSON.stringify(patterns));
      supabase.from('tenants').select('work_calendar_settings').eq('id', tId).maybeSingle().then(({ data }) => {
        const prev = ((data?.work_calendar_settings as Record<string, any>) || {});
        supabase.from('tenants').update({
          work_calendar_settings: { ...prev, calendar_patterns: patterns }
        }).eq('id', tId).then(() => {});
      });
    }
  } catch (e) {
    console.warn('LocalStorage calendar patterns save error:', e);
  }
};

export interface QualificationMaster {
  id: string;
  name: string;
  default_allowance: number;
  category: string;
  description: string;
  display_order: number;
}

export const DEFAULT_QUALIFICATIONS: QualificationMaster[] = [
  { id: 'qual-1', name: '第一種衛生管理者', default_allowance: 10000, category: '国家資格', description: '事業場の安全・衛生管理統括', display_order: 1 },
  { id: 'qual-2', name: '宅地建物取引士', default_allowance: 20000, category: '国家資格', description: '重要事項説明等の専任業務', display_order: 2 },
  { id: 'qual-3', name: '日商簿記2級', default_allowance: 5000, category: '公的資格', description: '経理・財務・原価計算業務', display_order: 3 },
  { id: 'qual-4', name: '基本情報技術者', default_allowance: 10000, category: '国家資格', description: 'IT・社内システム開発運用', display_order: 4 },
  { id: 'qual-5', name: '運行管理者', default_allowance: 15000, category: '国家資格', description: '安全運行・点呼指導管理', display_order: 5 },
  { id: 'qual-6', name: '登録販売者', default_allowance: 8000, category: '公的資格', description: '一般用医薬品販売管理', display_order: 6 },
  { id: 'qual-7', name: '介護福祉士', default_allowance: 15000, category: '国家資格', description: '専門介護・現場指導', display_order: 7 },
  { id: 'qual-8', name: 'フォークリフト運転技能講習修了', default_allowance: 3000, category: '技能講習', description: '物流・倉庫荷役業務', display_order: 8 },
];

export const getQualificationsFromStorage = (tId?: string | null): QualificationMaster[] => {
  try {
    if (tId) {
      const raw = localStorage.getItem(`company_qualifications_${tId}`);
      if (raw) return JSON.parse(raw);
    }
  } catch (e) {
    console.warn('LocalStorage qualifications parse error:', e);
  }
  return DEFAULT_QUALIFICATIONS;
};

export const saveQualificationsToStorage = (tId: string | null, quals: QualificationMaster[]) => {
  try {
    if (tId) {
      localStorage.setItem(`company_qualifications_${tId}`, JSON.stringify(quals));
      supabase.from('tenants').update({ qualification_masters_data: quals }).eq('id', tId).then(() => {});
    }
  } catch (e) {
    console.warn('LocalStorage qualifications save error:', e);
  }
};
