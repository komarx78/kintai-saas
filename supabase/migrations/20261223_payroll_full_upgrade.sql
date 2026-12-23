-- ============================================================================
-- 給与計算フルアップグレード（カスタム支給/控除項目・全銀設定・有給手当・日割り）
-- 冪等・無痛マイグレーションSQL
-- ============================================================================

-- 1. payroll_settings にカスタム項目マスタ・全銀振込元設定カラムを追加
ALTER TABLE public.payroll_settings
  ADD COLUMN IF NOT EXISTS custom_payroll_items jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS zengin_settings jsonb DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.payroll_settings.custom_payroll_items IS '会社独自のカスタム支給・控除項目マスタ（課税/非課税・残業算入区分対応）';
COMMENT ON COLUMN public.payroll_settings.zengin_settings IS '全銀(FB)データ出力用の振込元会社情報（委託者コード・銀行コード・支店コード・口座番号等）';

-- 2. payslips に有給休暇手当・日割りフラグ・カスタム支給/控除明細カラムを追加
ALTER TABLE public.payslips
  ADD COLUMN IF NOT EXISTS paid_leave_allowance numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS prorated_applied boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS custom_earnings jsonb DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS custom_deductions jsonb DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.payslips.paid_leave_allowance IS '時給・日給制スタッフの有給休暇手当（自動算出）';
COMMENT ON COLUMN public.payslips.prorated_applied IS '月途中入退社による日割り計算適用フラグ';
COMMENT ON COLUMN public.payslips.custom_earnings IS 'カスタム支給項目の金額マップ { itemId: amount }';
COMMENT ON COLUMN public.payslips.custom_deductions IS 'カスタム控除項目の金額マップ { itemId: amount }';
