import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL =
  process.env.VITE_SUPABASE_URL ||
  process.env.SUPABASE_URL ||
  'https://phhrulzeaomqsvrregpc.supabase.co';

const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  if (!SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(503).json({
      error:
        'サーバー側に SUPABASE_SERVICE_ROLE_KEY が設定されていません。Vercel の Environment Variables に Supabase の service_role キーを追加して再デプロイしてください。',
      code: 'MISSING_SERVICE_ROLE_KEY',
    });
  }

  try {
    // 1. 呼び出し元の特権管理者（superadmin）権限を厳格検証
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({ error: '認証トークンがありません。再ログインしてください。' });
    }

    const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: callerAuth, error: callerAuthErr } = await supabaseAdmin.auth.getUser(token);
    if (callerAuthErr || !callerAuth?.user) {
      return res.status(401).json({ error: 'ログインセッションが無効です。再ログインしてください。' });
    }

    const { data: callerProfile, error: callerProfileErr } = await supabaseAdmin
      .from('users')
      .select('role')
      .eq('id', callerAuth.user.id)
      .maybeSingle();

    if (callerProfileErr || !callerProfile || callerProfile.role !== 'superadmin') {
      return res.status(403).json({ error: 'この操作は販売者・特権管理者（superadmin）専用です。' });
    }

    // 2. リクエストパラメータ検証
    const body = req.body || {};
    const companyName = String(body.companyName || '').trim();
    const adminName = String(body.adminName || '').trim() || `${companyName} 管理者`;
    const adminEmail = String(body.adminEmail || '').trim().toLowerCase();
    const adminPassword = String(body.adminPassword || '');
    const selectedPlan = String(body.planType || 'trial');
    const trialEndsAt = body.trialEndsAt ? String(body.trialEndsAt) : null;
    const representativeName = String(body.representativeName || '').trim();
    const phoneNumber = String(body.phoneNumber || '').trim();
    const address = String(body.address || '').trim();

    if (!companyName) {
      return res.status(400).json({ error: '会社名を入力してください。' });
    }
    if (!adminEmail || !adminEmail.includes('@')) {
      return res.status(400).json({ error: '有効な管理者メールアドレスを入力してください。' });
    }
    if (adminPassword.length < 6) {
      return res.status(400).json({ error: '初期パスワードは6文字以上で設定してください。' });
    }

    // 3. Supabase Auth ユーザーをメール認証済み状態で即時発行
    const { data: createdAuth, error: createUserErr } = await supabaseAdmin.auth.admin.createUser({
      email: adminEmail,
      password: adminPassword,
      email_confirm: true,
      user_metadata: {
        name: adminName,
        company_name: companyName,
      },
    });

    if (createUserErr || !createdAuth?.user) {
      const msg = createUserErr?.message || 'ユーザー作成に失敗しました。';
      const isDuplicate =
        msg.toLowerCase().includes('already') ||
        msg.toLowerCase().includes('registered') ||
        msg.toLowerCase().includes('exists');
      return res.status(isDuplicate ? 409 : 400).json({
        error: isDuplicate
          ? `メールアドレス「${adminEmail}」は既に登録されています。別のメールアドレスをご指定ください。`
          : `管理者アカウントの発行に失敗しました: ${msg}`,
      });
    }

    const newUserId = createdAuth.user.id;

    // 4. DBトリガーで生成された public.users / tenant_id を確認（最大3回リトライ）
    let tenantId: string | null = null;
    for (let i = 0; i < 3; i++) {
      const { data: uRow } = await supabaseAdmin
        .from('users')
        .select('id, tenant_id, role')
        .eq('id', newUserId)
        .maybeSingle();
      if (uRow?.tenant_id) {
        tenantId = uRow.tenant_id;
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    // トリガーで未作成だった場合の安全フォールバック
    if (!tenantId) {
      const { data: newTenant, error: tInsertErr } = await supabaseAdmin
        .from('tenants')
        .insert([{ name: companyName }])
        .select('id')
        .single();
      if (tInsertErr || !newTenant?.id) {
        await supabaseAdmin.auth.admin.deleteUser(newUserId).catch(() => {});
        return res.status(500).json({
          error: `会社レコードの作成に失敗しました: ${tInsertErr?.message || 'unknown error'}`,
        });
      }
      tenantId = newTenant.id;
    }

    // 管理者ロールと名前を確実に紐付け
    await supabaseAdmin.from('users').upsert(
      {
        id: newUserId,
        email: adminEmail,
        name: adminName,
        role: 'admin',
        tenant_id: tenantId,
      },
      { onConflict: 'id' }
    );

    // 5. 会社専用カスタマイズ・初期基本設定を tenants & payroll_settings に反映
    const rawPolicy = body.customPolicy || {};
    const customPolicy = {
      kiosk_only_punch: Boolean(rawPolicy.kiosk_only_punch),
      hide_paid_leave_balance: Boolean(rawPolicy.hide_paid_leave_balance),
      hide_self_punch_undo: Boolean(rawPolicy.hide_self_punch_undo),
      kiosk_require_pin: Boolean(rawPolicy.kiosk_require_pin),
      kiosk_common_pin:
        typeof rawPolicy.kiosk_common_pin === 'string' && rawPolicy.kiosk_common_pin.trim().length > 0
          ? rawPolicy.kiosk_common_pin.trim().slice(0, 8)
          : '0000',
      locked_by_superadmin: Boolean(rawPolicy.locked_by_superadmin),
    };

    const closingDay = Number(body.closingDay || 31);
    const paymentMonth: 'current' | 'next' = body.paymentMonth === 'next' ? 'next' : 'current';
    const paymentDay = Number(body.paymentDay || 25);
    const defaultWorkStart = String(body.defaultWorkStart || '09:00');
    const defaultWorkEnd = String(body.defaultWorkEnd || '18:00');
    const defaultBreakMinutes = Number(body.defaultBreakMinutes ?? 60);

    const closingDayText = closingDay >= 31 ? '毎月末日' : `毎月${closingDay}日`;
    const paymentMonthText = paymentMonth === 'next' ? '翌月' : '当月';
    const paymentDayText = `${paymentMonthText}${paymentDay >= 31 ? '末日' : `${paymentDay}日`}（金融機関振込）`;

    const dbSafePlanType = ['shift_only', 'kintai_only', 'full_advance'].includes(selectedPlan)
      ? 'paid'
      : selectedPlan;

    const updatePayload: Record<string, unknown> = {
      name: companyName,
      representative_name: representativeName,
      phone_number: phoneNumber,
      address,
      plan_type: selectedPlan,
      status: selectedPlan === 'terminated' ? 'terminated' : selectedPlan === 'suspended' ? 'suspended' : 'active',
      trial_ends_at: trialEndsAt,
      work_calendar_settings: {
        custom_attendance_policy: customPolicy,
        default_work_start_time: defaultWorkStart,
        default_work_end_time: defaultWorkEnd,
        default_break_minutes: defaultBreakMinutes,
      },
      payroll_common_settings: {
        selected_saas_plan: selectedPlan,
        closing_day: closingDay,
        payment_month: paymentMonth,
        payment_day: paymentDay,
      },
      labor_contract_template_data: {
        closing_day_text: closingDayText,
        payment_day_text: paymentDayText,
      },
    };

    let { error: tenantUpdErr } = await supabaseAdmin
      .from('tenants')
      .update(updatePayload)
      .eq('id', tenantId);

    if (tenantUpdErr) {
      updatePayload.plan_type = dbSafePlanType;
      const retry = await supabaseAdmin.from('tenants').update(updatePayload).eq('id', tenantId);
      if (retry.error) {
        return res.status(500).json({
          error: `会社設定の保存に失敗しました: ${retry.error.message}`,
        });
      }
    }

    // 給与計算テーブルにも締日・支払日を同期
    await supabaseAdmin.from('payroll_settings').upsert(
      {
        tenant_id: tenantId,
        closing_day: closingDay,
        payment_month: paymentMonth,
        payment_day: paymentDay,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'tenant_id' }
    );

    const { data: finalTenant } = await supabaseAdmin
      .from('tenants')
      .select('*')
      .eq('id', tenantId)
      .maybeSingle();

    return res.status(200).json({
      success: true,
      tenant: finalTenant || { id: tenantId, ...updatePayload },
      adminUserId: newUserId,
      adminEmail,
    });
  } catch (err: any) {
    console.error('superadmin-create-tenant error:', err);
    return res.status(500).json({
      error: err?.message || '新規会社アカウントの開設中に予期しないエラーが発生しました。',
    });
  }
}
