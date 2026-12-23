import React, { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { Users, Save, ArrowLeft, Shield, UserPlus, X, Copy, Check, QrCode, Smartphone, Sparkles, Printer } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import AppSwitcher from '../components/AppSwitcher';
import { HelpGuideModal } from '../components/HelpGuideModal';
import { 
  getStoreLineQrCodeUrl,
  fetchStaffLineLinkMapFromDb
} from '../lib/lineMessaging';
import { LineLinkModal } from '../components/LineLinkModal';

interface EmployeeSetting {
  user_id: string;
  name: string;
  role: string;
  department?: string;
  employment_type?: string;
  has_shift_access: boolean;
  hire_date: string;
  max_hours_per_week: number;
  min_shift_hours: number; // 1回の最低勤務時間（例: 3時間）
  priority_score: number;
  default_role: string;
  base_wage: number;
}

const ShiftEmployeeMaster: React.FC = () => {
  const navigate = useNavigate();
  const [tenantId, setTenantId] = useState<string>('');
  const [employees, setEmployees] = useState<EmployeeSetting[]>([]);
  const [roles, setRoles] = useState<{name: string}[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [isLineQrModalOpen, setIsLineQrModalOpen] = useState(false);
  const [tenantName, setTenantName] = useState('');
  const [copySuccess, setCopySuccess] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [lineLinkedMap, setLineLinkedMap] = useState<Record<string, boolean>>({});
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

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setLoading(true);
    try {
      const { data: tId } = await supabase.rpc('get_user_tenant_id');
      let minHoursDbMap: Record<string, number> = {};
      if (tId) {
        setTenantId(tId);
        const { data: tData } = await supabase.from('tenants').select('name, work_calendar_settings').eq('id', tId).single();
        if (tData) {
          setTenantName(tData.name);
          minHoursDbMap = ((tData.work_calendar_settings as any)?.shift_min_hours_map as Record<string, number>) || {};
        }
      }

      const [usersRes, payrollRes] = await Promise.all([
        supabase.from('users').select('id, name, role, department, employment_type, has_shift_access').eq('tenant_id', tId),
        supabase.from('employee_payroll_profiles').select('user_id, hourly_wage, base_salary, salary_type').eq('tenant_id', tId)
      ]);
      const usersData = usersRes.data;
      const payrollMap = new Map((payrollRes.data || []).map((p: any) => [p.user_id, p]));

      if (tId) {
        // 📱 実DB（usersテーブル）から最新のLINE連携情報を取得（SSOT）
        const dbDetails = await fetchStaffLineLinkMapFromDb(tId);
        setDbLineLinkDetails(dbDetails);
        const boolMap: Record<string, boolean> = {};
        Object.entries(dbDetails).forEach(([uid, info]) => {
          boolMap[uid] = info.isLinked;
        });
        setLineLinkedMap(boolMap);
      }

      const { data: settingsData } = await supabase.from('shift_employee_settings').select('*').eq('tenant_id', tId);
      const { data: rolesData } = await supabase.from('shift_roles').select('name').eq('tenant_id', tId);
      
      if (rolesData) setRoles(rolesData);

      const merged = (usersData || []).map(u => {
        const s = (settingsData || []).find(sd => sd.user_id === u.id);
        const payProf: any = payrollMap.get(u.id);
        const resolvedWage = s?.base_wage !== undefined && s?.base_wage !== null && Number(s.base_wage) > 0
          ? Number(s.base_wage) 
          : (Number(payProf?.hourly_wage) || 0);

        return {
          user_id: u.id,
          name: u.name,
          role: u.role,
          department: u.department || '未設定',
          employment_type: u.employment_type === 'full-time' ? '正社員' : 'パート・アルバイト',
          has_shift_access: u.has_shift_access || false,
          hire_date: s?.hire_date || '',
          max_hours_per_week: s?.max_hours_per_week || 40,
          min_shift_hours: (s as any)?.min_shift_hours || minHoursDbMap[u.id] || Number(localStorage.getItem(`shift_employee_min_hours_${u.id}`) || 3),
          priority_score: s?.priority_score || 3,
          default_role: s?.default_role || '',
          base_wage: resolvedWage
        };
      });

      setEmployees(merged);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleUpdate = (userId: string, field: string, value: any) => {
    setEmployees(emps => emps.map(e => e.user_id === userId ? { ...e, [field]: value } : e));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const { data: tenantId } = await supabase.rpc('get_user_tenant_id');
      
      if (!tenantId) {
        alert('テナントIDが取得できませんでした。');
        return;
      }
      
      const minHoursUpdateMap: Record<string, number> = {};
      for (const emp of employees) {
        const userUpdatePayload: any = { has_shift_access: emp.has_shift_access };
        if (emp.hire_date) {
          userUpdatePayload.join_date = emp.hire_date;
        }
        await supabase.from('users').update(userUpdatePayload).eq('id', emp.user_id).eq('tenant_id', tenantId);
        if (emp.min_shift_hours) {
          minHoursUpdateMap[emp.user_id] = Number(emp.min_shift_hours);
        }
      }

      if (Object.keys(minHoursUpdateMap).length > 0) {
        try {
          // テナント設定（work_calendar_settings）へ最小シフト時間を永続化
          // ※マルチライン表記でクエリ単位を明確に分離
          const tenantRes = await supabase
            .from('tenants')
            .select('work_calendar_settings')
            .eq('id', tenantId)
            .maybeSingle();
          const prevWcs = ((tenantRes.data?.work_calendar_settings as Record<string, any>) || {});
          await supabase
            .from('tenants')
            .update({
              work_calendar_settings: {
                ...prevWcs,
                shift_min_hours_map: { ...(prevWcs.shift_min_hours_map || {}), ...minHoursUpdateMap }
              }
            })
            .eq('id', tenantId);
        } catch {
          // テナント設定同期失敗時も処理を継続
        }
      }

      for (const emp of employees.filter(e => e.has_shift_access)) {
        const { data: exist } = await supabase
          .from('shift_employee_settings')
          .select('id')
          .eq('user_id', emp.user_id)
          .eq('tenant_id', tenantId)
          .maybeSingle();

        // min_shift_hours はDB実カラム未配備のためLocalStorageにバックアップ保存
        if (emp.min_shift_hours) {
          localStorage.setItem(`shift_employee_min_hours_${emp.user_id}`, String(emp.min_shift_hours));
        }

        const payload = {
          tenant_id: tenantId,
          user_id: emp.user_id,
          hire_date: emp.hire_date || null,
          max_hours_per_week: emp.max_hours_per_week,
          priority_score: emp.priority_score,
          default_role: emp.default_role,
          base_wage: emp.base_wage,
          updated_at: new Date().toISOString()
        };

        if (exist) {
          await supabase.from('shift_employee_settings').update(payload).eq('id', exist.id).eq('tenant_id', tenantId);
        } else {
          await supabase.from('shift_employee_settings').insert(payload);
        }

        if (emp.base_wage > 0) {
          try {
            await supabase
              .from('employee_payroll_profiles')
              .update({ hourly_wage: emp.base_wage })
              .eq('user_id', emp.user_id)
              .eq('tenant_id', tenantId);
          } catch {}
        }
      }
      
      alert('シフト要員設定を保存しました！');
    } catch (err) {
      console.error(err);
      alert('保存に失敗しました');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 p-6 font-sans text-slate-800">
      <div className="max-w-7xl mx-auto">
        <div className="flex items-center justify-between mb-8 bg-white p-4 rounded-2xl shadow-sm border border-slate-200">
          <div className="flex items-center space-x-4">
            <button onClick={() => navigate('/shift/admin')} className="p-2 hover:bg-slate-100 rounded-full transition-colors">
              <ArrowLeft className="w-5 h-5 text-slate-600" />
            </button>
            <h1 className="text-2xl font-bold flex items-center">
              <Users className="w-6 h-6 mr-3 text-indigo-600" />
              シフト要員マスタ（AI条件設定）
            </h1>
          </div>
          <div className="flex space-x-3 items-center flex-wrap gap-y-2">
            <button 
              onClick={() => setIsLineQrModalOpen(true)}
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl flex items-center transition shadow-sm font-bold text-sm cursor-pointer border border-emerald-500"
              title="アルバイト・パート向け店舗貼り出し用LINE友だち追加QRコードを表示します"
            >
              <QrCode className="w-4 h-4 mr-2 text-emerald-200" />
              <span>📱 LINE友だち追加QRコード</span>
            </button>

            <button 
              onClick={() => setIsInviteModalOpen(true)}
              className="bg-white border border-indigo-200 text-indigo-600 px-4 py-2 rounded-xl flex items-center hover:bg-indigo-50 transition shadow-sm font-bold text-sm cursor-pointer"
            >
              <UserPlus className="w-4 h-4 mr-2" /> 従業員を新規招待
            </button>
            <button 
              onClick={handleSave} 
              disabled={saving}
              className="bg-indigo-600 text-white px-6 py-2 rounded-xl flex items-center hover:bg-indigo-700 transition shadow-sm font-bold cursor-pointer"
            >
              {saving ? <div className="animate-spin w-5 h-5 border-2 border-white/30 border-t-white rounded-full"></div> : <><Save className="w-5 h-5 mr-2" />一括保存</>}
            </button>

            <button
              onClick={() => setIsHelpOpen(true)}
              className="bg-white text-indigo-700 border border-indigo-200 px-3.5 py-2 rounded-xl flex items-center space-x-1.5 transition font-bold text-sm shadow-sm cursor-pointer"
              title="シフト要員マスタの役割・目的を見る"
            >
              <span className="text-base">❓</span>
              <span>使い方ガイド</span>
            </button>

            <AppSwitcher currentApp="shift" role="admin" />
          </div>
        </div>

        <div className="bg-white rounded-2xl shadow-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-200 text-sm text-slate-600">
                <th className="p-4 font-bold text-center">シフト対象</th>
                <th className="p-4 font-bold text-center">📱 LINE連携</th>
                <th className="p-4 font-bold">氏名</th>
                <th className="p-4 font-bold">所属部署 / 区分</th>
                <th className="p-4 font-bold">メイン役割</th>
                <th className="p-4 font-bold text-center">入社日</th>
                <th className="p-4 font-bold text-center">優先度 (5=最高)</th>
                <th className="p-4 font-bold text-center">週上限(時間)</th>
                <th className="p-4 font-bold text-center">最低勤務(h/回)</th>
                <th className="p-4 font-bold text-right">基本時給</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={10} className="p-8 text-center"><div className="animate-spin w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full mx-auto"></div></td></tr>
              ) : employees.length === 0 ? (
                <tr><td colSpan={10} className="p-8 text-center text-slate-500 font-bold">システムに従業員が登録されていません。「従業員を新規招待」から登録してください。</td></tr>
              ) : (
                employees.map(emp => (
                  <tr key={emp.user_id} className={`hover:bg-indigo-50/30 transition-colors ${!emp.has_shift_access ? 'opacity-50 grayscale' : ''}`}>
                    <td className="p-4 text-center">
                      <input 
                        type="checkbox" 
                        checked={emp.has_shift_access}
                        onChange={e => handleUpdate(emp.user_id, 'has_shift_access', e.target.checked)}
                        className="w-5 h-5 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 cursor-pointer"
                      />
                    </td>
                    <td className="p-4 text-center">
                      <button
                        type="button"
                        onClick={() => setLineLinkModalState({
                          isOpen: true,
                          userId: emp.user_id,
                          userName: emp.name || 'スタッフ'
                        })}
                        className={`px-2.5 py-1 rounded-full text-xs font-bold transition flex items-center gap-1 mx-auto cursor-pointer shadow-2xs border ${
                          dbLineLinkDetails[emp.user_id]?.isLinked || lineLinkedMap[emp.user_id]
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300 hover:bg-emerald-200'
                            : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                        }`}
                        title="クリックでワンタイム4桁PIN発行・LINE連携モーダルを開きます"
                      >
                        {dbLineLinkDetails[emp.user_id]?.isLinked || lineLinkedMap[emp.user_id] ? (
                          <>
                            <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                            <span>🟢 連携済{dbLineLinkDetails[emp.user_id]?.lineDisplayName ? ` (${dbLineLinkDetails[emp.user_id].lineDisplayName})` : ''}</span>
                          </>
                        ) : (
                          <>
                            <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                            <span>📲 未連携（PIN発行）</span>
                          </>
                        )}
                      </button>
                    </td>
                    <td className="p-4">
                      <div className="font-bold flex items-center">
                        {emp.name}
                        {emp.role === 'admin' && <Shield className="w-4 h-4 ml-2 text-amber-500" />}
                      </div>
                    </td>
                    <td className="p-4">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-xs font-bold text-slate-700">{emp.department}</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded-full w-fit font-bold ${emp.employment_type === '正社員' ? 'bg-blue-50 text-blue-700 border border-blue-200' : 'bg-amber-50 text-amber-700 border border-amber-200'}`}>
                          {emp.employment_type}
                        </span>
                      </div>
                    </td>
                    <td className="p-4">
                      <select disabled={!emp.has_shift_access} value={emp.default_role} onChange={e => handleUpdate(emp.user_id, 'default_role', e.target.value)} className="w-full bg-slate-50 border border-slate-200 rounded p-2 text-sm font-bold disabled:bg-slate-100">
                        <option value="">未設定</option>
                        {roles.map(r => <option key={r.name} value={r.name}>{r.name}</option>)}
                      </select>
                    </td>
                    <td className="p-4 text-center">
                      <input disabled={!emp.has_shift_access} type="date" value={emp.hire_date} onChange={e => handleUpdate(emp.user_id, 'hire_date', e.target.value)} className="w-full bg-slate-50 border border-slate-200 rounded p-2 text-sm font-bold text-center disabled:bg-slate-100" />
                    </td>
                    <td className="p-4 text-center">
                      <input disabled={!emp.has_shift_access} type="number" min="1" max="5" value={emp.priority_score} onChange={e => handleUpdate(emp.user_id, 'priority_score', Number(e.target.value))} className="w-20 bg-slate-50 border border-slate-200 rounded p-2 text-sm font-bold text-center inline-block disabled:bg-slate-100" />
                    </td>
                    <td className="p-4 text-center">
                      <input disabled={!emp.has_shift_access} type="number" min="0" max="168" value={emp.max_hours_per_week} onChange={e => handleUpdate(emp.user_id, 'max_hours_per_week', Number(e.target.value))} className="w-20 bg-slate-50 border border-slate-200 rounded p-2 text-sm font-bold text-center inline-block disabled:bg-slate-100" />
                    </td>
                    <td className="p-4 text-center">
                      <input disabled={!emp.has_shift_access} type="number" min="1" max="24" value={emp.min_shift_hours} onChange={e => handleUpdate(emp.user_id, 'min_shift_hours', Number(e.target.value))} title="1出勤あたりの最低勤務時間（例: 3時間）" className="w-20 bg-slate-50 border border-slate-200 rounded p-2 text-sm font-bold text-center inline-block disabled:bg-slate-100" />
                    </td>
                    <td className="p-4 text-right">
                      <input disabled={!emp.has_shift_access} type="number" step="10" value={emp.base_wage} onChange={e => handleUpdate(emp.user_id, 'base_wage', Number(e.target.value))} className="w-24 bg-slate-50 border border-slate-200 rounded p-2 text-sm font-bold text-right inline-block disabled:bg-slate-100" />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      
      {/* Invite Modal */}
      {isInviteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
          <div className="bg-white rounded-2xl text-left overflow-hidden shadow-2xl w-full max-w-md flex flex-col">
            <div className="bg-white px-6 pt-6 pb-4">
              <div className="flex justify-between items-center mb-4">
                <h3 className="text-xl font-bold text-slate-900 flex items-center">
                  <UserPlus className="w-6 h-6 mr-2 text-indigo-600" />
                  従業員を招待する
                </h3>
                <button onClick={() => setIsInviteModalOpen(false)} className="text-slate-400 hover:text-slate-600 transition-colors">
                  <X className="h-6 w-6" />
                </button>
              </div>
              <div className="mb-6 bg-indigo-50 p-4 rounded-xl border border-indigo-100">
                <p className="text-sm text-indigo-800 mb-2 font-bold">
                  以下の招待リンクをコピーして、LINEやメールで従業員に送信してください。
                </p>
                <p className="text-xs text-indigo-600">
                  ※従業員がリンクからアカウントを作成すると、自動的にあなたの会社（{tenantName}）の所属となり、この一覧に表示されます。
                </p>
              </div>
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-2">招待リンク</label>
                <div className="flex mt-1">
                  <input
                    type="text"
                    readOnly
                    value={`${window.location.origin}/login?mode=signup&tenant_id=${tenantId}`}
                    className="flex-1 bg-slate-50 border border-slate-200 rounded-l-xl px-3 py-2 text-sm text-slate-600 font-mono focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(`${window.location.origin}/login?mode=signup&tenant_id=${tenantId}`);
                      setCopySuccess(true);
                      setTimeout(() => setCopySuccess(false), 2000);
                    }}
                    className={`px-4 py-2 rounded-r-xl text-white font-bold text-sm transition-colors flex items-center ${copySuccess ? 'bg-emerald-500 hover:bg-emerald-600' : 'bg-indigo-600 hover:bg-indigo-700'}`}
                  >
                    {copySuccess ? <><Check className="w-4 h-4 mr-1" />完了</> : <><Copy className="w-4 h-4 mr-1" />コピー</>}
                  </button>
                </div>
              </div>
            </div>
            <div className="bg-slate-50 px-6 py-4 flex justify-end">
              <button onClick={() => setIsInviteModalOpen(false)} className="bg-white border border-slate-300 text-slate-700 px-6 py-2.5 rounded-xl hover:bg-slate-50 font-bold transition">
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 📱 店舗用 LINE友だち追加QRコード モーダル（店舗掲示・スタッフ連携用） */}
      {isLineQrModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl text-left overflow-hidden shadow-2xl w-full max-w-lg flex flex-col border border-slate-200">
            <div className="bg-gradient-to-r from-emerald-600 via-teal-600 to-indigo-600 p-6 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center text-white">
                  <Smartphone className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-black flex items-center gap-1.5">
                    📱 店舗用 LINE友だち追加QRコード
                  </h3>
                  <p className="text-xs text-emerald-100 mt-0.5">
                    アルバイト・パート向け 店舗掲示用ポスター
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setIsLineQrModalOpen(false)} 
                className="p-1.5 rounded-full hover:bg-white/20 text-white transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-6 max-h-[75vh] overflow-y-auto">
              {/* 店舗名バッジ */}
              <div className="text-center">
                <span className="text-xs font-bold text-slate-500">対象店舗 / 企業</span>
                <h4 className="text-xl font-black text-slate-900 mt-0.5">{tenantName || '自社店舗'}</h4>
              </div>

              {/* QRコード表示枠 */}
              <div className="bg-gradient-to-b from-emerald-50 to-teal-50/30 p-6 rounded-3xl border-2 border-emerald-200 text-center flex flex-col items-center shadow-inner">
                <div className="bg-white p-4 rounded-2xl shadow-md border border-slate-200 inline-block">
                  <img 
                    src={getStoreLineQrCodeUrl(tenantId, tenantName)} 
                    alt="LINE友だち追加QRコード" 
                    className="w-48 h-48 rounded-xl object-contain mx-auto"
                  />
                </div>
                <div className="mt-3 flex items-center gap-1.5 text-emerald-800 font-black text-sm">
                  <Sparkles className="w-4 h-4 text-emerald-600" />
                  <span>「みんなのらくまる労務」公式LINE</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  スマホのカメラでスキャンするだけで即座に連携スタート！
                </p>
              </div>

              {/* スタッフ向け 3ステップ登録案内 */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-2.5">
                <div className="text-xs font-bold text-slate-700">📌 スタッフの登録手順（30秒で完了）:</div>
                <div className="space-y-2 text-xs text-slate-600">
                  <div className="flex items-start gap-2">
                    <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">1</span>
                    <span>上のQRコードをスマホのカメラで読み取ります。</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">2</span>
                    <span>「みんなのらくまる労務」を友だち追加します。</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">3</span>
                    <span>トーク画面に表示されるリストから「自分の名前」を選ぶだけで連携完了！</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="bg-slate-50 px-6 py-4 border-t border-slate-200 flex items-center justify-between">
              <button 
                onClick={() => window.print()} 
                className="bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold px-4 py-2.5 rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4 text-emerald-400" />
                <span>この画面をA4印刷する（店舗掲示用）</span>
              </button>
              <button 
                onClick={() => setIsLineQrModalOpen(false)} 
                className="bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-bold px-5 py-2.5 rounded-xl transition cursor-pointer"
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ❓ 使い方ガイドモーダル */}
      <HelpGuideModal 
        screenKey="shift_employees" 
        isOpen={isHelpOpen} 
        onClose={() => setIsHelpOpen(false)} 
      />

      {/* 📱 スタッフ専用 ワンタイムPIN LINE公式アカウント自動連携モーダル */}
      <LineLinkModal
        isOpen={lineLinkModalState.isOpen}
        onClose={() => {
          setLineLinkModalState(prev => ({ ...prev, isOpen: false }));
          fetchData();
        }}
        userId={lineLinkModalState.userId}
        userName={lineLinkModalState.userName}
        tenantId={tenantId}
        onLinkedSuccess={fetchData}
      />
    </div>
  );
};

export default ShiftEmployeeMaster;