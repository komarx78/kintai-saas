import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Clock,
  Globe,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Settings,
  Tablet,
  CheckCircle2,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  ATTENDANCE_LANG_OPTIONS,
  type AttendanceDictKey,
  type AttendanceLang,
  getAttendanceText,
  loadAttendanceLang,
  saveAttendanceLang,
  translateAttendanceStatus,
} from '../lib/attendanceI18n';
import {
  type CustomAttendancePolicy,
  DEFAULT_CUSTOM_ATTENDANCE_POLICY,
  normalizeCustomAttendancePolicy,
} from '../lib/attendancePolicy';

interface StaffItem {
  id: string;
  name: string;
  department?: string | null;
  role?: string | null;
}

interface TodayRecord {
  id: string;
  user_id: string;
  check_in_time?: string | null;
  check_out_time?: string | null;
  status?: string | null;
}

export default function KioskPunchPage() {
  const navigate = useNavigate();
  const [lang, setLang] = useState<AttendanceLang>(() => loadAttendanceLang());
  const t = (key: AttendanceDictKey, params?: Record<string, string | number>) =>
    getAttendanceText(lang, key, params);

  const [currentTime, setCurrentTime] = useState(new Date());
  const [loading, setLoading] = useState(true);
  const [tenantId, setTenantId] = useState<string>('');
  const [companyName, setCompanyName] = useState<string>('');
  const [policy, setPolicy] = useState<CustomAttendancePolicy>(DEFAULT_CUSTOM_ATTENDANCE_POLICY);
  const [staffList, setStaffList] = useState<StaffItem[]>([]);
  const [todayRecordsMap, setTodayRecordsMap] = useState<Record<string, TodayRecord>>({});

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | '未出勤' | '勤務中' | '退勤済'>('all');

  const [selectedStaff, setSelectedStaff] = useState<StaffItem | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [isPunching, setIsPunching] = useState(false);
  const [successBanner, setSuccessBanner] = useState<{ name: string; action: 'in' | 'out'; time: string } | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const loadKioskData = useCallback(async (activeTenantId: string) => {
    const today = new Date().toLocaleDateString('en-CA');
    const [usersRes, recordsRes, tenantRes] = await Promise.all([
      supabase
        .from('users')
        .select('id, name, department, role')
        .eq('tenant_id', activeTenantId)
        .order('name', { ascending: true }),
      supabase
        .from('attendance_records')
        .select('id, user_id, check_in_time, check_out_time, status')
        .eq('tenant_id', activeTenantId)
        .eq('date', today),
      supabase
        .from('tenants')
        .select('name, work_calendar_settings')
        .eq('id', activeTenantId)
        .maybeSingle(),
    ]);

    if (usersRes.data) {
      setStaffList(usersRes.data);
    }

    const recMap: Record<string, TodayRecord> = {};
    (recordsRes.data || []).forEach((r: any) => {
      recMap[r.user_id] = r;
    });
    setTodayRecordsMap(recMap);

    if (tenantRes.data) {
      setCompanyName(tenantRes.data.name || '');
      const cal = tenantRes.data.work_calendar_settings as Record<string, any> | null;
      setPolicy(normalizeCustomAttendancePolicy(cal?.custom_attendance_policy));
    }
  }, []);

  useEffect(() => {
    const init = async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) {
          navigate('/');
          return;
        }
        const { data: profile } = await supabase
          .from('users')
          .select('tenant_id, role')
          .eq('id', user.id)
          .maybeSingle();

        if (!profile?.tenant_id) {
          navigate('/portal');
          return;
        }
        setTenantId(profile.tenant_id);
        await loadKioskData(profile.tenant_id);
      } finally {
        setLoading(false);
      }
    };
    init();
  }, [loadKioskData, navigate]);

  const getStaffStatus = (userId: string): '未出勤' | '勤務中' | '退勤済' => {
    const rec = todayRecordsMap[userId];
    if (!rec) return '未出勤';
    if (rec.check_out_time) return '退勤済';
    if (rec.check_in_time) return '勤務中';
    return '未出勤';
  };

  const handleChangeLang = (nextLang: AttendanceLang) => {
    setLang(nextLang);
    saveAttendanceLang(nextLang);
  };

  const handleSelectStaff = (staff: StaffItem) => {
    setSelectedStaff(staff);
    setPinInput('');
    setPinError('');
  };

  const handleKioskPunch = async (action: 'in' | 'out') => {
    if (!selectedStaff || !tenantId || isPunching) return;

    if (policy.kiosk_require_pin && pinInput.trim() !== policy.kiosk_common_pin) {
      setPinError(t('kioskPinError'));
      return;
    }

    setIsPunching(true);
    setPinError('');
    const today = new Date().toLocaleDateString('en-CA');
    const now = new Date().toLocaleTimeString('en-GB');
    const existing = todayRecordsMap[selectedStaff.id];

    try {
      if (action === 'in') {
        const payload = {
          user_id: selectedStaff.id,
          tenant_id: tenantId,
          date: today,
          check_in_time: now,
          check_out_time: null,
          status: '勤務中',
          check_in_device: 'tablet',
          check_out_device: null,
        };

        if (existing?.id) {
          const { error } = await supabase
            .from('attendance_records')
            .update(payload)
            .eq('id', existing.id)
            .eq('tenant_id', tenantId);
          if (error) {
            const { error: fbErr } = await supabase
              .from('attendance_records')
              .update({ check_in_time: now, check_out_time: null, status: '勤務中' })
              .eq('id', existing.id)
              .eq('tenant_id', tenantId);
            if (fbErr) throw fbErr;
          }
        } else {
          const { error } = await supabase.from('attendance_records').insert(payload);
          if (error) {
            const { error: fbErr } = await supabase.from('attendance_records').insert({
              user_id: selectedStaff.id,
              tenant_id: tenantId,
              date: today,
              check_in_time: now,
              status: '勤務中',
            });
            if (fbErr) throw fbErr;
          }
        }
      } else {
        if (!existing?.id) return;
        const { error } = await supabase
          .from('attendance_records')
          .update({
            check_out_time: now,
            status: '退勤済',
            check_out_device: 'tablet',
          })
          .eq('id', existing.id)
          .eq('tenant_id', tenantId);
        if (error) {
          const { error: fbErr } = await supabase
            .from('attendance_records')
            .update({ check_out_time: now, status: '退勤済' })
            .eq('id', existing.id)
            .eq('tenant_id', tenantId);
          if (fbErr) throw fbErr;
        }
      }

      await loadKioskData(tenantId);
      const staffName = selectedStaff.name;
      setSelectedStaff(null);
      setPinInput('');
      setSuccessBanner({ name: staffName, action, time: now.substring(0, 5) });
      setTimeout(() => {
        setSuccessBanner((prev) => (prev?.name === staffName ? null : prev));
      }, 3500);
    } catch (err: any) {
      alert((action === 'in' ? t('alertPunchInError') : t('alertPunchOutError')) + (err.message || err));
    } finally {
      setIsPunching(false);
    }
  };

  const filteredStaff = staffList.filter((s) => {
    const matchQuery =
      !searchQuery.trim() ||
      s.name.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
      (s.department || '').toLowerCase().includes(searchQuery.trim().toLowerCase());
    if (!matchQuery) return false;
    if (statusFilter === 'all') return true;
    return getStaffStatus(s.id) === statusFilter;
  });

  const countWorking = staffList.filter((s) => getStaffStatus(s.id) === '勤務中').length;
  const countNotIn = staffList.filter((s) => getStaffStatus(s.id) === '未出勤').length;
  const countOut = staffList.filter((s) => getStaffStatus(s.id) === '退勤済').length;

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col overflow-x-hidden">
      {/* トップヘッダー */}
      <header className="bg-slate-900 text-white px-4 sm:px-6 py-3.5 shadow-md sticky top-0 z-30">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 flex items-center justify-center shrink-0 shadow-sm">
              <Tablet className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-indigo-300 truncate">{t('kioskHeaderBadge')}</div>
              <h1 className="text-base sm:text-lg font-black truncate">{companyName || 'みんなの らくまる労務'}</h1>
            </div>
          </div>

          {/* デジタル大時計 */}
          <div className="flex items-center gap-2 bg-slate-800 border border-slate-700 px-4 py-1.5 rounded-2xl">
            <Clock className="w-5 h-5 text-indigo-400 shrink-0" />
            <div className="text-right">
              <div className="text-[10px] text-slate-400 font-bold">
                {currentTime.toLocaleDateString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' })}
              </div>
              <div className="text-2xl sm:text-3xl font-black tracking-wider tabular-nums leading-none">
                {currentTime.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center bg-slate-800 border border-slate-700 rounded-xl px-2.5 py-1.5">
              <Globe className="w-4 h-4 text-indigo-400 mr-1.5 shrink-0" />
              <select
                aria-label={t('langLabel')}
                value={lang}
                onChange={(e) => handleChangeLang(e.target.value as AttendanceLang)}
                className="bg-transparent text-xs font-bold text-white focus:outline-none cursor-pointer"
              >
                {ATTENDANCE_LANG_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code} className="text-slate-900">
                    {opt.flag} {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => tenantId && loadKioskData(tenantId)}
              className="p-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-xl text-slate-300 hover:text-white transition cursor-pointer"
              title="更新"
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (window.confirm(t('kioskConfirmExit'))) {
                  navigate('/settings/company?tab=attendance_rules');
                }
              }}
              className="px-3 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-xl text-xs font-bold text-slate-300 hover:text-white transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Settings className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">{t('kioskBackAdmin')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* 打刻完了トーストバナー */}
      {successBanner && (
        <div className="bg-emerald-600 text-white px-4 py-4 shadow-lg animate-in fade-in">
          <div className="max-w-4xl mx-auto flex items-center justify-center gap-3 text-base sm:text-xl font-black">
            <CheckCircle2 className="w-7 h-7 shrink-0" />
            <span>
              {successBanner.name} —{' '}
              {successBanner.action === 'in' ? t('punchIn') : t('punchOut')} ({successBanner.time})
            </span>
          </div>
        </div>
      )}

      {/* メインエリア */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 space-y-5">
        {/* 検索＆ステータスフィルタ */}
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('kioskSearchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: 'all', label: `${t('kioskAllStaff')} (${staffList.length})` },
                { key: '未出勤', label: `${t('statusNotCheckedIn')} (${countNotIn})` },
                { key: '勤務中', label: `${t('statusWorking')} (${countWorking})` },
                { key: '退勤済', label: `${t('statusCheckedOut')} (${countOut})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStatusFilter(tab.key)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer whitespace-nowrap ${
                  statusFilter === tab.key
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* スタッフカード一覧 */}
        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center text-slate-500 gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
            <span className="text-sm font-bold">{t('loading')}</span>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {filteredStaff.map((staff) => {
              const st = getStaffStatus(staff.id);
              const rec = todayRecordsMap[staff.id];
              const badgeClass =
                st === '勤務中'
                  ? 'bg-blue-100 text-blue-700 border-blue-200'
                  : st === '退勤済'
                    ? 'bg-orange-100 text-orange-700 border-orange-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200';
              const cardBorder =
                st === '勤務中'
                  ? 'border-blue-300 bg-blue-50/40'
                  : st === '退勤済'
                    ? 'border-orange-200 bg-orange-50/30'
                    : 'border-slate-200 bg-white';

              return (
                <button
                  key={staff.id}
                  type="button"
                  onClick={() => handleSelectStaff(staff)}
                  className={`text-left p-4 rounded-2xl border-2 ${cardBorder} hover:border-indigo-500 hover:shadow-md transition cursor-pointer flex flex-col justify-between min-h-[126px] active:scale-[0.98]`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-1.5 mb-2">
                      <span className={`text-[11px] font-black px-2 py-0.5 rounded-full border whitespace-nowrap ${badgeClass}`}>
                        {translateAttendanceStatus(st, lang)}
                      </span>
                      {staff.department && (
                        <span className="text-[10px] text-slate-400 font-bold truncate">{staff.department}</span>
                      )}
                    </div>
                    <div className="text-base sm:text-lg font-black text-slate-900 truncate">{staff.name}</div>
                  </div>

                  <div className="mt-3 pt-2 border-t border-slate-200/70 flex items-center justify-between text-[11px] font-bold text-slate-500">
                    {rec?.check_in_time ? (
                      <span className="font-mono text-slate-700">
                        {rec.check_in_time.substring(0, 5)}
                        {rec.check_out_time ? ` - ${rec.check_out_time.substring(0, 5)}` : ' 〜'}
                      </span>
                    ) : (
                      <span className="text-indigo-600">{t('kioskTapToPunch')} →</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </main>

      {/* 打刻実行モーダル */}
      {selectedStaff && (() => {
        const st = getStaffStatus(selectedStaff.id);
        const rec = todayRecordsMap[selectedStaff.id];
        return (
          <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-in fade-in">
            <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden border border-slate-200">
              <div className="p-5 bg-slate-900 text-white flex items-center justify-between">
                <div>
                  <div className="text-xs text-indigo-300 font-bold">{selectedStaff.department || companyName}</div>
                  <h2 className="text-xl font-black mt-0.5">{selectedStaff.name}</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedStaff(null)}
                  className="p-2 rounded-full hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>

              <div className="p-6 space-y-5">
                <div className="text-center">
                  <div className="text-xs text-slate-500 font-bold mb-1">{t('currentTime')}</div>
                  <div className="text-4xl font-black text-slate-900 tabular-nums">
                    {currentTime.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </div>
                  <div className="mt-2 inline-flex items-center gap-2 text-xs font-bold text-slate-600">
                    <span>{t('currentStatus')}</span>
                    <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-800">
                      {translateAttendanceStatus(st, lang)}
                    </span>
                    {rec?.check_in_time && (
                      <span className="font-mono text-indigo-700">
                        ({rec.check_in_time.substring(0, 5)}
                        {rec.check_out_time ? ` - ${rec.check_out_time.substring(0, 5)}` : ''})
                      </span>
                    )}
                  </div>
                </div>

                {policy.kiosk_require_pin && (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2">
                    <label className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-indigo-600" />
                      <span>{t('kioskPinLabel')}</span>
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={8}
                      value={pinInput}
                      onChange={(e) => {
                        setPinInput(e.target.value);
                        setPinError('');
                      }}
                      placeholder="••••"
                      className="w-full text-center text-2xl tracking-[0.5em] font-black py-2.5 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    {pinError && <p className="text-xs font-bold text-rose-600 text-center">{pinError}</p>}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={st === '勤務中' || isPunching}
                    onClick={() => handleKioskPunch('in')}
                    className="py-5 px-3 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:opacity-35 text-white font-black text-lg shadow-lg shadow-blue-200 transition cursor-pointer disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    {isPunching ? <Loader2 className="w-5 h-5 animate-spin" /> : st === '退勤済' ? t('rePunchIn') : t('punchIn')}
                  </button>
                  <button
                    type="button"
                    disabled={st !== '勤務中' || isPunching}
                    onClick={() => handleKioskPunch('out')}
                    className="py-5 px-3 rounded-2xl bg-orange-500 hover:bg-orange-600 disabled:opacity-35 text-white font-black text-lg shadow-lg shadow-orange-200 transition cursor-pointer disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    {isPunching ? <Loader2 className="w-5 h-5 animate-spin" /> : t('punchOut')}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedStaff(null)}
                  className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl text-xs font-bold transition cursor-pointer"
                >
                  {t('close')}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
