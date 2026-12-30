import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { 
  Clock, CalendarDays, LayoutDashboard, ChevronRight, DollarSign, LogOut, 
  UserCheck, Building2, Bell, Edit3, HelpCircle, QrCode, Printer 
} from 'lucide-react';
import { fetchAnnouncements, type AnnouncementItem } from '../lib/announcements';
import { fetchRevisionContracts } from '../lib/revisionContracts';
import { purgeTenantLocalStorageCache } from '../lib/tenantCache';
import { StaffInviteModal } from '../components/StaffInviteModal';
import { RAKUMARU_OFFICIAL_LINE_CONSTANTS } from '../lib/lineMessaging';

type UserData = {
  id: string;
  name: string;
  role: 'superadmin' | 'admin' | 'user';
  tenant_id: string;
  has_kintai_access: boolean;
  has_shift_access: boolean;
};

export default function Portal() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [userData, setUserData] = useState<UserData | null>(null);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [appBadges, setAppBadges] = useState<Record<string, { count: number; label: string }>>({});
  const [isStaffInviteModalOpen, setIsStaffInviteModalOpen] = useState(false);
  const [companyName, setCompanyName] = useState<string>('自社');

  useEffect(() => {
    fetchUserData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchUserData = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        navigate('/');
        return;
      }

      const { data, error } = await supabase
        .from('users')
        .select('name, role, tenant_id, has_kintai_access, has_shift_access')
        .eq('id', user.id)
        .maybeSingle();

      if (error || !data) {
        console.warn('User record missing in Portal, signing out:', user.id);
        await supabase.auth.signOut();
        navigate('/');
        return;
      }
      const fullUserData: UserData = {
        id: user.id,
        name: data.name,
        role: data.role,
        tenant_id: data.tenant_id,
        has_kintai_access: data.has_kintai_access,
        has_shift_access: data.has_shift_access,
      };
      setUserData(fullUserData);

      // お知らせ一覧のロード（DB自動同期）
      const list = await fetchAnnouncements(data?.tenant_id);
      setAnnouncements(list);

      // 📄 会社名および未押印の労働条件通知書チェック（DB自動同期）
      if (data?.tenant_id) {
        purgeTenantLocalStorageCache(data.tenant_id);
        const { data: tenantRow } = await supabase
          .from('tenants')
          .select('name')
          .eq('id', data.tenant_id)
          .maybeSingle();
        if (tenantRow?.name && tenantRow.name.trim() !== '') {
          setCompanyName(tenantRow.name.trim());
        } else {
          setCompanyName('自社');
        }

        // 🔔 各アプリ右上のLINE風通知バッジ件数を実DBから並列集計（テナント完全分離）
        const isAdminRole = data.role === 'admin' || data.role === 'superadmin';
        const nextBadges: Record<string, { count: number; label: string }> = {};

        try {
          const [contracts, leaveRes, onbRes, docReqRes] = await Promise.all([
            fetchRevisionContracts(data.tenant_id).catch(() => []),
            supabase
              .from('leave_requests')
              .select('id, user_id, type, status')
              .eq('tenant_id', data.tenant_id),
            supabase
              .from('employee_onboarding_profiles')
              .select('id, user_id, status')
              .eq('tenant_id', data.tenant_id),
            supabase
              .from('employee_document_submissions')
              .select('id, user_id, status')
              .eq('tenant_id', data.tenant_id)
          ]);

          const leaveRows = leaveRes.data || [];
          const onbRows = onbRes.data || [];
          const docReqRows = docReqRes.data || [];

          if (isAdminRole) {
            // 1. 勤怠・有給管理：未承認の有給・休暇・打刻修正申請
            const pendingKintai = leaveRows.filter(
              (r: any) => r.type !== 'シフト希望' && (r.status === '申請中' || r.status === 'pending')
            ).length;
            if (pendingKintai > 0) {
              nextBadges.kintai = { count: pendingKintai, label: `申請の承認待ち ${pendingKintai}件` };
            }

            // 2. シフト管理：未処理のシフト希望提出
            const pendingShifts = leaveRows.filter(
              (r: any) => r.type === 'シフト希望' && (r.status === '申請中' || r.status === 'pending')
            ).length;
            if (pendingShifts > 0) {
              nextBadges.shift = { count: pendingShifts, label: `シフト希望提出 ${pendingShifts}件` };
            }

            // 3. 給与計算・明細：未押印の労働条件通知書
            const pendingContractsAll = contracts.filter(c => c.status === 'pending_signature').length;
            if (pendingContractsAll > 0) {
              nextBadges.payroll = { count: pendingContractsAll, label: `通知書の押印待ち ${pendingContractsAll}件` };
            }

            // 4. 入退社・労務手続き：提出済み確認待ち + 書類申請待ち
            const submittedOnb = onbRows.filter((o: any) => o.status === 'submitted').length;
            const pendingDocReqs = docReqRows.filter((d: any) => d.status === 'pending' || d.status === '申請中').length;
            const onboardingTotal = submittedOnb + pendingDocReqs;
            if (onboardingTotal > 0) {
              nextBadges.onboarding = { count: onboardingTotal, label: `確認・書類対応待ち ${onboardingTotal}件` };
            }
          } else {
            // 従業員向け通知バッジ
            // 1. 給与計算・明細：自分宛の未押印労働条件通知書
            const myPendingContracts = contracts.filter(
              c => (c.user_id === user.id || c.user_name === data.name) && c.status === 'pending_signature'
            ).length;
            if (myPendingContracts > 0) {
              nextBadges.payroll = { count: myPendingContracts, label: `労働条件通知書 押印待ち ${myPendingContracts}件` };
            }

            // 2. 入退社・労務手続き：未提出の入社手続き
            const myPendingOnb = onbRows.filter(
              (o: any) => o.user_id === user.id && (o.status === 'pending' || o.status === 'in_progress')
            ).length;
            if (myPendingOnb > 0) {
              nextBadges.onboarding = { count: myPendingOnb, label: `手続きの入力・提出待ち` };
            }
          }
        } catch (badgeErr) {
          console.warn('Portal notification badge aggregation warning:', badgeErr);
        }

        setAppBadges(nextBadges);
      }
    } catch (err) {
      console.error(err);
      navigate('/');
    } finally {
      setLoading(false);
    }
  };

  const navigateWithTenant = (path: string) => {
    const tid = userData?.tenant_id;
    if (tid && !path.includes('tenant_id=')) {
      const separator = path.includes('?') ? '&' : '?';
      navigate(`${path}${separator}tenant_id=${tid}`);
    } else {
      navigate(path);
    }
  };

  const handleLogout = async () => {
    purgeTenantLocalStorageCache();
    await supabase.auth.signOut();
    navigate('/');
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex justify-center items-center">
        <div className="animate-spin rounded-full h-12 w-12 border-4 border-blue-500 border-t-transparent"></div>
      </div>
    );
  }

  const role = userData?.role || 'user';
  const name = userData?.name || 'ゲスト';

  const apps = [
    {
      id: 'kintai',
      title: '勤怠・有給管理',
      description: '日々の打刻、労働時間の集計、有給休暇の申請・承認を行います。',
      icon: <Clock className="w-7 h-7 text-white drop-shadow-md" />,
      path: (role === 'admin' || role === 'superadmin') ? '/kintai/admin' : '/kintai/user',
      color: 'bg-gradient-to-br from-blue-500 via-blue-400 to-cyan-400 shadow-md ring-1 ring-white/40',
      hoverColor: 'hover:border-blue-300 hover:shadow-[0_15px_30px_-10px_rgba(59,130,246,0.3)]',
    },
    {
      id: 'shift',
      title: 'シフト管理',
      description: 'シフトの作成、パターンの設定、自分のシフトの確認を行います。',
      icon: <CalendarDays className="w-7 h-7 text-white drop-shadow-md" />,
      path: (role === 'admin' || role === 'superadmin') ? '/shift/admin' : '/shift/user',
      color: 'bg-gradient-to-br from-indigo-500 via-purple-500 to-pink-500 shadow-md ring-1 ring-white/40',
      hoverColor: 'hover:border-indigo-300 hover:shadow-[0_15px_30px_-10px_rgba(99,102,241,0.3)]',
    },
    {
      id: 'support',
      title: 'システム操作Q&A・改善要望',
      description: '本システムの初心者向け公式操作ガイド、機能改善リクエスト（回収ボックス）はこちら',
      icon: <HelpCircle className="w-7 h-7 text-white drop-shadow-md" />,
      path: '/support',
      color: 'bg-gradient-to-br from-violet-600 via-indigo-600 to-blue-700 shadow-md ring-1 ring-white/40',
      hoverColor: 'hover:border-indigo-300 hover:shadow-[0_15px_30px_-10px_rgba(99,102,241,0.3)]',
    },
    {
      id: 'payroll',
      title: '給与計算・明細',
      description: '勤怠打刻から給与を自動試算、割増手当・社保・税金控除、Web明細の発行を行います。',
      icon: <DollarSign className="w-7 h-7 text-white drop-shadow-md" />,
      path: (role === 'admin' || role === 'superadmin') ? '/payroll/admin' : '/payroll/user',
      color: 'bg-gradient-to-br from-emerald-500 via-teal-500 to-cyan-500 shadow-md ring-1 ring-white/40',
      hoverColor: 'hover:border-emerald-300 hover:shadow-[0_15px_30px_-10px_rgba(16,185,129,0.3)]',
    },
    {
      id: 'onboarding',
      title: '入退社・労務手続き',
      description: (role === 'admin' || role === 'superadmin') 
        ? '入社・退職の書類作成、労働条件通知書（雇用契約書）の自動生成、全マスタ即時同期を行います。'
        : '給与振込口座・通帳写真、通勤費、マイナンバー、扶養控除申告書の提出を行います。',
      icon: <UserCheck className="w-7 h-7 text-white drop-shadow-md" />,
      path: (role === 'admin' || role === 'superadmin') ? '/onboarding/admin' : '/onboarding/my',
      color: 'bg-gradient-to-br from-cyan-600 via-blue-600 to-indigo-700 shadow-md ring-1 ring-white/40',
      hoverColor: 'hover:border-cyan-300 hover:shadow-[0_15px_30px_-10px_rgba(6,182,212,0.3)]',
    },
    ...(role === 'admin' || role === 'superadmin' ? [{
      id: 'settings',
      title: '会社・全社マスタ設定',
      description: '企業基本情報、配属部署、年間休日カレンダー、就業時間、給与締め日、就業規則（AI連動）を一元管理します。',
      icon: <Building2 className="w-7 h-7 text-white drop-shadow-md" />,
      path: '/settings/company',
      color: 'bg-gradient-to-br from-indigo-600 via-purple-600 to-slate-800 shadow-md ring-1 ring-white/40',
      hoverColor: 'hover:border-purple-300 hover:shadow-[0_15px_30px_-10px_rgba(147,51,234,0.3)]',
    }] : [])
  ];

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 flex flex-col font-sans overflow-x-hidden">
      {/* Header */}
      <header className="bg-white/80 backdrop-blur-md border-b border-gray-200 px-3 sm:px-6 py-3 sm:py-4 flex items-center justify-between gap-2 sticky top-0 z-30 shadow-sm">
        <div className="flex items-center space-x-2 sm:space-x-3 min-w-0">
          <div className="relative flex items-center justify-center p-2 sm:p-2.5 rounded-xl bg-gradient-to-br from-blue-600 via-indigo-600 to-purple-600 shadow-md ring-1 ring-white/30 overflow-hidden shrink-0">
            <div className="absolute inset-0 bg-gradient-to-tr from-white/40 to-transparent opacity-60"></div>
            <LayoutDashboard className="w-5 h-5 sm:w-6 sm:h-6 text-white relative z-10 drop-shadow-md" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm sm:text-xl font-black bg-clip-text text-transparent bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 tracking-tight whitespace-nowrap">
              みんなの らくまる労務
            </h1>
            <p className="text-[10px] sm:text-xs text-gray-500 font-medium whitespace-nowrap truncate">統合ポータルダッシュボード</p>
          </div>
        </div>
        
        <div className="flex items-center space-x-1.5 sm:space-x-3 shrink-0">
          {(role === 'admin' || role === 'superadmin') && (
            <>
              <button
                type="button"
                onClick={() => setIsStaffInviteModalOpen(true)}
                className="bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold text-xs p-2 md:px-3.5 md:py-2 rounded-xl transition border border-emerald-300 flex items-center gap-1.5 cursor-pointer shadow-xs whitespace-nowrap shrink-0"
                title="スタッフ向け公式LINE友だち追加QRコードや店舗用A4印刷を表示します"
              >
                <span className="text-sm">💬</span>
                <span className="hidden md:inline">公式LINE案内</span>
              </button>

              <button
                onClick={() => navigateWithTenant('/settings/company')}
                className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs p-2 md:px-3.5 md:py-2 rounded-xl transition border border-indigo-200 flex items-center gap-1.5 cursor-pointer shadow-xs whitespace-nowrap shrink-0"
                title="会社・全社マスタ設定"
              >
                <Building2 className="w-4 h-4 shrink-0" />
                <span className="hidden md:inline">会社・全社マスタ設定</span>
              </button>
            </>
          )}

          <div className="hidden lg:flex items-center space-x-2 bg-gray-50 px-3 py-1.5 rounded-full border border-gray-200 whitespace-nowrap shrink-0">
            <span className="text-xs text-gray-500 font-medium">ログイン中:</span>
            <span className="text-xs font-bold text-gray-700">{name}</span>
            <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider ${
              role === 'superadmin' ? 'bg-purple-100 text-purple-700' :
              role === 'admin' ? 'bg-blue-100 text-blue-700' : 'bg-emerald-100 text-emerald-700'
            }`}>
              {role === 'superadmin' ? '総管理者' : role === 'admin' ? '管理者' : '従業員'}
            </span>
          </div>

          <button 
            onClick={handleLogout}
            className="flex items-center text-sm font-medium text-gray-500 hover:text-red-600 p-2 sm:p-0 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="ログアウト"
          >
            <LogOut className="w-4 h-4 sm:mr-1.5 shrink-0" />
            <span className="hidden sm:inline">ログアウト</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-12 space-y-6 sm:space-y-8">

        {/* 💬 公式LINE スタッフ連携・店舗案内センター（特等席プレミアムカード） */}
        <div className="bg-gradient-to-r from-emerald-950 via-slate-900 to-teal-950 border-2 border-emerald-500/80 rounded-3xl p-5 sm:p-6 shadow-xl text-white relative overflow-hidden animate-fade-in-up">
          <div className="absolute right-0 top-0 w-80 h-80 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none"></div>

          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 relative z-10">
            <div className="space-y-2 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xl">💬</span>
                <h3 className="text-base sm:text-lg font-black tracking-tight flex items-center gap-2">
                  {role === 'admin' || role === 'superadmin' ? '公式LINE スタッフ連携・店舗案内センター' : '公式LINE 友だち追加（通知受取用）'}
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-mono font-bold">
                    全社共通SSOT
                  </span>
                </h3>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300 bg-emerald-900/60 px-2.5 py-0.5 rounded-full border border-emerald-700/60">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                  {RAKUMARU_OFFICIAL_LINE_CONSTANTS.accountName}（{RAKUMARU_OFFICIAL_LINE_CONSTANTS.basicId}）接続稼働中
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                {role === 'admin' || role === 'superadmin'
                  ? 'シフト希望提出依頼・シフト確定通知・Web給与明細通知をスタッフのLINEへ自動配信します。店長個人のLINEは一切使用せず、安全かつ確実にスタッフへ連絡が届きます。'
                  : 'あなたの確定シフトやWeb給与明細の発行通知がLINEに届きます。店長個人のLINEを通さず、安全・確実に連絡を受け取れます。'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsStaffInviteModalOpen(true)}
                className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-black shadow-lg shadow-emerald-950/60 flex items-center gap-1.5 transition cursor-pointer"
              >
                <QrCode className="w-4 h-4" />
                <span>{role === 'admin' || role === 'superadmin' ? '公式LINE QRコードを表示' : 'LINE友だち追加QRを開く'}</span>
              </button>
              {(role === 'admin' || role === 'superadmin') && (
                <button
                  type="button"
                  onClick={() => setIsStaffInviteModalOpen(true)}
                  className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/40 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Printer className="w-4 h-4" />
                  <span>🖨️ 店舗貼付用A4 POPを印刷</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="mb-10 text-center animate-fade-in-up">
          <h2 className="text-3xl font-extrabold text-gray-900 tracking-tight mb-3">
            利用するアプリケーションを選択してください
          </h2>
          <p className="text-gray-500 text-lg">
            みんなの らくまる労務 へようこそ。以下のサービスが利用可能です。
          </p>
        </div>

        <div className={`grid gap-6 ${role === 'admin' || role === 'superadmin' ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1 md:grid-cols-3 max-w-6xl mx-auto'}`}>
          {apps.filter(app => {
            if (role === 'superadmin') return true;
            if (role === 'admin') {
              if (app.id === 'kintai') return true;
              if (app.id === 'shift') return true;
              if (app.id === 'support') return true;
              if (app.id === 'payroll') return true;
              if (app.id === 'onboarding') return true;
              if (app.id === 'settings') return true;
              return false;
            }
            // 従業員が利用できるものは「勤怠・有給管理」「シフト管理」「給与計算・明細」「入退社・労務手続き」「社内Q&A・目安箱」
            if (app.id === 'kintai') return userData?.has_kintai_access !== false;
            if (app.id === 'shift') return userData?.has_shift_access !== false;
            if (app.id === 'payroll') return true;
            if (app.id === 'onboarding') return true;
            if (app.id === 'support') return true;
            return false;
          }).map((app, index) => {
            const badge = appBadges[app.id];
            return (
              <button
                key={app.id}
                onClick={() => navigateWithTenant(app.path)}
                className={`
                  relative group text-left bg-white/80 backdrop-blur-md rounded-2xl p-8 border shadow-sm 
                  transition-all duration-300 ease-out transform hover:-translate-y-1 hover:bg-white
                  flex flex-col h-full animate-fade-in-up cursor-pointer ${app.hoverColor}
                  ${badge && badge.count > 0 ? 'border-rose-200 ring-1 ring-rose-100' : 'border-transparent'}
                `}
                style={{ animationDelay: `${index * 100}ms` }}
              >
                {/* 🔴 LINE風 通知件数バッジ（カード右上） */}
                {badge && badge.count > 0 && (
                  <span
                    className="absolute -top-2.5 -right-2.5 z-20 min-w-[30px] h-[30px] px-2 rounded-full bg-gradient-to-br from-rose-500 to-red-600 text-white text-xs font-black flex items-center justify-center shadow-lg shadow-red-500/40 ring-4 ring-white animate-bounce"
                    style={{ animationDuration: '2.4s' }}
                    title={badge.label}
                  >
                    {badge.count > 99 ? '99+' : badge.count}
                  </span>
                )}

                <div className="flex items-start justify-between w-full mb-6">
                  <div className={`relative p-4 rounded-2xl flex items-center justify-center overflow-hidden transition-transform duration-300 group-hover:scale-105 ${app.color}`}>
                    <div className="absolute inset-0 bg-white/20 mix-blend-overlay"></div>
                    <div className="relative z-10">{app.icon}</div>
                  </div>
                  <div className="w-10 h-10 rounded-full bg-gray-50 flex items-center justify-center group-hover:bg-blue-50 group-hover:scale-110 transition-all duration-300 shadow-sm border border-gray-100 group-hover:border-blue-100">
                    <ChevronRight className="w-5 h-5 text-gray-400 group-hover:text-blue-500 transition-colors" />
                  </div>
                </div>
                
                <h3 className="text-2xl font-bold text-gray-800 mb-3 group-hover:text-blue-700 transition-colors">
                  {app.title}
                </h3>
                
                <p className="text-gray-500 leading-relaxed flex-1">
                  {app.description}
                </p>

                {badge && badge.count > 0 && (
                  <div className="mt-4 pt-3 border-t border-rose-100 flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-[11px] font-black text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-full whitespace-nowrap">
                      <Bell className="w-3 h-3 text-rose-600 shrink-0" />
                      <span>{badge.label}</span>
                    </span>
                  </div>
                )}
              </button>
            );
          })}
        </div>
        
        {/* 📢 社内お知らせ掲示板 */}
        <div className="mt-16 bg-white rounded-3xl shadow-sm border border-gray-200 p-6 sm:p-8 animate-fade-in-up" style={{ animationDelay: '300ms' }}>
          <div className="flex items-center justify-between mb-6 pb-3 border-b border-gray-100">
            <h3 className="text-lg font-black text-gray-800 flex items-center gap-2">
              <span className="w-2.5 h-6 bg-gradient-to-b from-blue-600 to-indigo-600 rounded-full"></span>
              <Bell className="w-5 h-5 text-indigo-600" />
              社内お知らせ・アップデート
            </h3>
            <div className="flex items-center gap-2">
              <button
                onClick={() => navigate('/support')}
                className="text-xs font-bold text-violet-600 hover:text-violet-700 bg-violet-50 hover:bg-violet-100 border border-violet-200 px-3 py-1.5 rounded-xl transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                <span>システムQ&A・改善要望</span>
              </button>
              {(role === 'admin' || role === 'superadmin') && (
                <button
                  onClick={() => navigate('/settings/company')}
                  className="text-xs font-bold text-indigo-600 hover:text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-3 py-1.5 rounded-xl transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  title="会社マスタ設定でお知らせを管理・編集"
                >
                  <Edit3 className="w-3.5 h-3.5 shrink-0" />
                  <span>お知らせを管理</span>
                </button>
              )}
            </div>
          </div>

          <div className="divide-y divide-gray-100">
            {announcements.length === 0 ? (
              <p className="text-xs text-gray-400 py-4 text-center">現在新しいお知らせはありません</p>
            ) : (
              announcements.map((item) => (
                <div key={item.id} className="py-3.5 hover:bg-slate-50/60 transition rounded-xl px-2 sm:px-3">
                  <div className="flex flex-col sm:flex-row sm:items-baseline gap-2 sm:gap-3">
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-mono font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
                        {item.date}
                      </span>
                      {item.tag && (
                        <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200">
                          {item.tag}
                        </span>
                      )}
                    </div>
                    <div className="flex-1">
                      <h4 className="text-sm font-bold text-slate-800">
                        {item.title}
                      </h4>
                      {item.content && (
                        <p className="text-xs text-slate-500 mt-1 leading-relaxed whitespace-pre-line">
                          {item.content}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </main>

      {/* 💬 スタッフ招待 ＆ 公式LINE QR案内モーダル */}
      <StaffInviteModal
        isOpen={isStaffInviteModalOpen}
        onClose={() => setIsStaffInviteModalOpen(false)}
        companyName={companyName || '自社'}
        tenantId={userData?.tenant_id}
        defaultTab="line"
      />
    </div>
  );
}
