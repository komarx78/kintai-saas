-- =====================================================================
-- 20261223_fix_all_schema_consistency.sql
-- みんなのらくまる労務：スキーマ完全整合＆LINE通知ログテーブル冪等マイグレーション
-- ※未実行状態でもアプリ側は既存の work_calendar_settings / payroll_common_settings で
--   400/404エラー0件で完全動作しますが、将来の拡張・SQL直参照用に配備いたします。
-- =====================================================================

-- 1. LINE通知送信ログテーブル（憲法10条：無限通知スパム物理遮断＆監査証跡用）
CREATE TABLE IF NOT EXISTS public.line_notification_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  notification_type text NOT NULL DEFAULT 'general',
  sent_count integer NOT NULL DEFAULT 0,
  skipped_count integer NOT NULL DEFAULT 0,
  payload jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_line_notification_logs_tenant_created
  ON public.line_notification_logs (tenant_id, created_at DESC);

ALTER TABLE public.line_notification_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'line_notification_logs'
      AND policyname = 'tenant_isolation_line_notification_logs'
  ) THEN
    CREATE POLICY tenant_isolation_line_notification_logs
      ON public.line_notification_logs
      FOR ALL
      TO authenticated
      USING (tenant_id = public.get_user_tenant_id())
      WITH CHECK (tenant_id = public.get_user_tenant_id());
  END IF;
END $$;

GRANT SELECT ON public.line_notification_logs TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.line_notification_logs TO authenticated, service_role;

-- 2. system_settings の月額変更届座標カラム補完
ALTER TABLE public.system_settings
  ADD COLUMN IF NOT EXISTS monthly_revision_doc_coordinates jsonb;

-- 3. tenants の各帳票座標カラム補完（work_calendar_settings.doc_coordinates と併用可）
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS tax_doc_coordinates jsonb,
  ADD COLUMN IF NOT EXISTS bonus_doc_coordinates jsonb,
  ADD COLUMN IF NOT EXISTS employment_acq_doc_coordinates jsonb,
  ADD COLUMN IF NOT EXISTS employment_loss_doc_coordinates jsonb,
  ADD COLUMN IF NOT EXISTS health_pension_acq_doc_coordinates jsonb,
  ADD COLUMN IF NOT EXISTS health_pension_loss_doc_coordinates jsonb,
  ADD COLUMN IF NOT EXISTS monthly_revision_doc_coordinates jsonb,
  ADD COLUMN IF NOT EXISTS spouse_doc_coordinates jsonb;

-- 4. leave_requests 添付ファイル補助カラム補完
ALTER TABLE public.leave_requests
  ADD COLUMN IF NOT EXISTS attachment_url text,
  ADD COLUMN IF NOT EXISTS attachment_name text;
