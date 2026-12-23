-- ============================================================================
-- 控除の計算設定（欠勤控除・遅刻早退控除）JSONBカラム追加マイグレーション（冪等・無痛）
-- ============================================================================
ALTER TABLE public.payroll_settings
  ADD COLUMN IF NOT EXISTS deduction_settings jsonb DEFAULT '{
    "absence_enabled": true,
    "absence_base_mode": "base_only",
    "absence_days_basis": "fixed_days",
    "monthly_standard_days": 20,
    "monthly_standard_hours": 160,
    "late_early_enabled": true,
    "late_early_base_mode": "base_and_fixed_allowances",
    "deduction_rounding": "floor"
  }'::jsonb;

COMMENT ON COLUMN public.payroll_settings.deduction_settings IS '欠勤・遅刻早退などの控除計算設定（対象賃金・割る日数・端数処理）';
