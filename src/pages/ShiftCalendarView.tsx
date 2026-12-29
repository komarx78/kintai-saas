/**
 * 🎨【周瑜・色彩革命版】全8ボタンの規格統一（h-[46px]）＆重複なしモダンカラーパレット配備
 */
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { ArrowLeft, ChevronLeft, ChevronRight, Plus, User, X, Save, Clock, Trash2, Wand2, RotateCcw, AlertTriangle, AlertCircle, Users, ChevronDown, CheckCircle2, Scale, Sparkles, ArrowRightLeft, Calendar, Briefcase, Printer, Building2, MessageSquare, Send, Smartphone, HelpCircle, LayoutGrid, AlignLeft, Search, Eye, EyeOff } from 'lucide-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { format, addDays, startOfWeek, endOfWeek, startOfMonth, endOfMonth, eachDayOfInterval } from 'date-fns';
import { ja } from 'date-fns/locale';
import { generateAutoShift, rebalanceDraftShifts } from '../lib/shiftAlgorithm';
import AppSwitcher from '../components/AppSwitcher';
import { HelpGuideModal } from '../components/HelpGuideModal';
import { ConfirmedShiftCalendarModal } from '../components/ConfirmedShiftCalendarModal';
import { fetchStoresUnified, getStoresFromStorage } from '../lib/storeMaster';
import { 
  getAllStaffLineLinkMap, 
  syncStaffLineLinkFromDb,
  formatStaffShiftLineMessage, 
  sendConfirmedShiftsViaLine, 
  formatEmergencyHelpLineMessage,
  sendEmergencyHelpViaLine,
  type LineStaffSummary 
} from '../lib/lineMessaging';

interface Shift {
  id: string;
  user_id: string;
  target_date: string;
  start_time: string;
  end_time: string;
  status: string;
  role: string;
  user?: { name: string; department?: string; store_name?: string };
  store_name?: string; // 勤務先店舗（応援先店舗）
}

interface ShiftRole {
  name: string;
  color: string;
}

const ShiftCalendarView: React.FC = () => {
  const navigate = useNavigate();
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [roles, setRoles] = useState<ShiftRole[]>([]);
  const [requirements, setRequirements] = useState<any[]>([]);
  const [rawRequests, setRawRequests] = useState<any[]>([]);
  const [userRoleMapState, setUserRoleMapState] = useState<Record<string, string>>({});
  const [isWorkloadPanelOpen, setIsWorkloadPanelOpen] = useState(false);

  // 🏪 複数店舗・店舗間応援機能用State
  const [selectedDepartment, setSelectedDepartment] = useState<string>('all'); // 'all' または '本店' など
  const [enableStoreHelp, setEnableStoreHelp] = useState<boolean>(false);
  const [departmentsList, setDepartmentsList] = useState<string[]>([]);

  const location = useLocation();
  const queryDate = new URLSearchParams(location.search).get('date');
  const [baseDate, setBaseDate] = useState(queryDate ? new Date(queryDate) : new Date());
  const [loading, setLoading] = useState(true);
  const [displayPeriod, setDisplayPeriod] = useState<'1day' | '1week' | '2weeks' | '1month' | 'half_month'>('1week');
  const isPeriodInitializedRef = useRef(false);

  // 🎨 視認性革命：表示モード（一覧マトリクス表 vs 時間軸タイムライン）＆絞り込みState
  const [viewMode, setViewMode] = useState<'matrix' | 'timeline'>(() => (queryDate ? 'timeline' : 'matrix'));
  const [timelineRange, setTimelineRange] = useState<'business' | 'daytime' | 'full'>('business');
  const [selectedRoleFilter, setSelectedRoleFilter] = useState<string>('all');
  const [staffSearchQuery, setStaffSearchQuery] = useState<string>('');
  const [showRequestsOverlay, setShowRequestsOverlay] = useState<boolean>(true);
  const [showFlowGuide, setShowFlowGuide] = useState<boolean>(false);
  const [focusedTimelineDate, setFocusedTimelineDate] = useState<string | null>(queryDate || null);

  let startDate: Date, endDate: Date;
  if (displayPeriod === '1day') {
    startDate = baseDate;
    endDate = baseDate;
  } else if (displayPeriod === '1week') {
    startDate = startOfWeek(baseDate, { weekStartsOn: 1 });
    endDate = endOfWeek(baseDate, { weekStartsOn: 1 });
  } else if (displayPeriod === '2weeks') {
    startDate = startOfWeek(baseDate, { weekStartsOn: 1 });
    endDate = addDays(startDate, 13);
  } else if (displayPeriod === 'half_month') {
    if (baseDate.getDate() <= 15) {
      startDate = startOfMonth(baseDate);
      endDate = new Date(baseDate.getFullYear(), baseDate.getMonth(), 15);
    } else {
      startDate = new Date(baseDate.getFullYear(), baseDate.getMonth(), 16);
      endDate = endOfMonth(baseDate);
    }
  } else {
    startDate = startOfMonth(baseDate);
    endDate = endOfMonth(baseDate);
  }

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalData, setModalData] = useState<Partial<Shift>>({});
  const [saving, setSaving] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isUnpublishing, setIsUnpublishing] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isRebalancing, setIsRebalancing] = useState(false);

  // 策B：未配置スタッフ専用 クイック救済アシスト用State
  const [rescueStaffId, setRescueStaffId] = useState<string | null>(null);
  const [isRescuing, setIsRescuing] = useState(false);

  // 🏢 正社員シフト個別先入れエディタ用State（曜日固定完全撤廃・日別変動シフト対応）
  const [isStaffPresetModalOpen, setIsStaffPresetModalOpen] = useState(false);
  const [selectedStaffId, setSelectedStaffId] = useState<string>('');
  // 社員ID -> 日付文字列 (yyyy-MM-dd) -> { isOff, startTime, endTime }
  const [staffDateConfigs, setStaffDateConfigs] = useState<Record<string, Record<string, { isOff: boolean; startTime: string; endTime: string }>>>({});
  const [isPresetting, setIsPresetting] = useState(false);

  // 📋 確定版シフトカレンダー（店舗貼り出し・印刷用）モーダル用State
  const [isConfirmedCalendarOpen, setIsConfirmedCalendarOpen] = useState(false);

  // 📱 LINE確定シフト送信モーダル用State
  const [tenantId, setTenantId] = useState<string>('');
  const [isLineSendModalOpen, setIsLineSendModalOpen] = useState(false);
  const [isLineSending, setIsLineSending] = useState(false);
  const [lineSendSuccessMessage, setLineSendSuccessMessage] = useState<string | null>(null);
  const [selectedPreviewStaffId, setSelectedPreviewStaffId] = useState<string | null>(null);

  // 🚨 緊急代打ヘルプ募集モーダル用State（欠員・突発休み救済）
  const [isEmergencyModalOpen, setIsEmergencyModalOpen] = useState(false);
  const [emergencyHelpTarget, setEmergencyHelpTarget] = useState<{
    shiftId: string;
    userId: string;
    targetDate: string;
    startTime: string;
    endTime: string;
    role: string;
    storeName?: string;
  } | null>(null);
  const [emergencyRewardNote, setEmergencyRewardNote] = useState<string>('まかない付き / 急募手当支給');
  const [isEmergencySending, setIsEmergencySending] = useState(false);

  // 🏪 店舗切り替え時に店舗ごとの必要枠（Requirements）をDB優先で再読み込み
  useEffect(() => {
    const loadStoreRequirements = async () => {
      try {
        const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
        if (!tenantIdData) return;

        const targetStore = selectedDepartment === 'all' ? null : selectedDepartment;

        // 1. DBから店舗別の必要枠を取得
        let reqQuery = supabase
          .from('advanced_shift_requirements')
          .select('*')
          .eq('tenant_id', tenantIdData)
          .is('target_date', null);

        if (targetStore) {
          reqQuery = reqQuery.eq('store_name', targetStore);
        } else {
          reqQuery = reqQuery.is('store_name', null);
        }

        const { data: dbReqs } = await reqQuery;

        if (dbReqs && dbReqs.length > 0) {
          setRequirements(dbReqs);
          return;
        }

        // 2. 店舗別枠がDBにない場合、全社共通枠（store_name IS NULL）を取得
        if (targetStore) {
          const { data: allReqs } = await supabase
            .from('advanced_shift_requirements')
            .select('*')
            .eq('tenant_id', tenantIdData)
            .is('target_date', null)
            .is('store_name', null);
          if (allReqs && allReqs.length > 0) {
            setRequirements(allReqs);
            return;
          }
        }

        // 3. ローカルキャッシュフォールバック
        const storeKey = `shift_reqs_${tenantIdData}_${selectedDepartment}`;
        const cached = localStorage.getItem(storeKey);
        if (cached) {
          const parsed = JSON.parse(cached);
          const formatted: any[] = [];
          const weekdays = parsed['平日'] || [];
          const weekends = parsed['土日'] || [];
          const holidays = parsed['祝日'] || [];
          weekdays.forEach((r: any) => {
            [1, 2, 3, 4, 5].forEach(dow => {
              formatted.push({
                day_of_week: dow,
                role: r.role,
                required_count: r.count,
                start_time: `${String(r.startHour).padStart(2, '0')}:00:00`,
                end_time: `${String(r.endHour).padStart(2, '0')}:00:00`
              });
            });
          });
          weekends.forEach((r: any) => {
            [0, 6].forEach(dow => {
              formatted.push({
                day_of_week: dow,
                role: r.role,
                required_count: r.count,
                start_time: `${String(r.startHour).padStart(2, '0')}:00:00`,
                end_time: `${String(r.endHour).padStart(2, '0')}:00:00`
              });
            });
          });
          holidays.forEach((r: any) => {
            formatted.push({
              day_of_week: 7,
              role: r.role,
              required_count: r.count,
              start_time: `${String(r.startHour).padStart(2, '0')}:00:00`,
              end_time: `${String(r.endHour).padStart(2, '0')}:00:00`
            });
          });
          if (formatted.length > 0) {
            setRequirements(formatted);
          }
        }
      } catch (e) {
        console.warn('Store req load note:', e);
      }
    };
    loadStoreRequirements();
  }, [selectedDepartment]);

  useEffect(() => {
    fetchSettingsAndData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseDate, displayPeriod]);

  const fetchSettingsAndData = async () => {
    setLoading(true);
    try {
      const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
      if (!tenantIdData) {
        setLoading(false);
        return;
      }
      setTenantId(tenantIdData);

      // 📱 DBからスタッフLINE連携状態を同期（新入社員の追加情報を即時引き継ぎ）
      await syncStaffLineLinkFromDb(tenantIdData);

      // シフト設定（表示期間、店舗応援機能ON/OFF）
      const { data: settings } = await supabase.from('shift_settings').select('shift_period, enable_store_help').eq('tenant_id', tenantIdData).maybeSingle();
      const localHelp = localStorage.getItem(`shift_store_help_${tenantIdData}`);
      setEnableStoreHelp(settings?.enable_store_help ?? (localHelp === 'true'));

      const isSingleDayQuery = new URLSearchParams(location.search).has('date');
      let activePeriod = displayPeriod;

      // 初回ロード時のみDBのシフト設定（またはクエリパラメータ）を反映
      if (!isPeriodInitializedRef.current) {
        isPeriodInitializedRef.current = true;
        if (isSingleDayQuery) {
          activePeriod = '1day';
        } else if (settings?.shift_period) {
          activePeriod = settings.shift_period as any;
        }
        if (activePeriod !== displayPeriod) {
          setDisplayPeriod(activePeriod);
        }
      } else if (isSingleDayQuery) {
        activePeriod = '1day';
      }

      let startD: Date;
      let endD: Date;
      if (activePeriod === '1day') {
        startD = baseDate;
        endD = baseDate;
      } else if (activePeriod === '1week') {
        startD = startOfWeek(baseDate, { weekStartsOn: 1 }); // 月曜始まり
        endD = endOfWeek(baseDate, { weekStartsOn: 1 });
      } else if (activePeriod === '2weeks') {
        startD = startOfWeek(baseDate, { weekStartsOn: 1 });
        endD = addDays(startD, 13);
      } else if (activePeriod === 'half_month') {
        if (baseDate.getDate() <= 15) {
          startD = startOfMonth(baseDate);
          endD = new Date(baseDate.getFullYear(), baseDate.getMonth(), 15);
        } else {
          startD = new Date(baseDate.getFullYear(), baseDate.getMonth(), 16);
          endD = endOfMonth(baseDate);
        }
      } else {
        startD = startOfMonth(baseDate);
        endD = endOfMonth(baseDate);
      }

      const startStr = format(startD, 'yyyy-MM-dd');
      const endStr = format(endD, 'yyyy-MM-dd');

      const { data: rolesData } = await supabase.from('shift_roles').select('*').eq('tenant_id', tenantIdData).order('display_order');
      if (rolesData && rolesData.length > 0) {
        setRoles(rolesData);
      } else {
        setRoles([{name: 'ホール', color: '#4F46E5'}, {name: 'キッチン', color: '#EA580C'}]);
      }

      // ユーザー一覧（所属店舗 store_name を含めて取得、エラー時は安全に除外して取得）
      let usersList: any[] = [];
      const { data: uDataWithStore, error: uErrWithStore } = await supabase
        .from('users')
        .select('id, name, role, employment_type, department, store_name')
        .eq('tenant_id', tenantIdData);

      if (!uErrWithStore && uDataWithStore) {
        usersList = uDataWithStore;
      } else {
        const { data: uDataWithoutStore } = await supabase
          .from('users')
          .select('id, name, role, employment_type, department')
          .eq('tenant_id', tenantIdData);
        usersList = uDataWithoutStore || [];
      }

      // LocalStorage user_positions からの store_name フォールバックマージ
      try {
        const localPosMap = JSON.parse(localStorage.getItem(`user_positions_${tenantIdData}`) || '{}');
        usersList = usersList.map(u => ({
          ...u,
          store_name: u.store_name || localPosMap[u.id]?.store_name || ''
        }));
      } catch {}

      // 🏪 店舗マスタ（store_masters）から純粋な店舗リストを取得（総務・人事・営業などの本部部門は完全除外）
      let storeNames: string[] = [];
      try {
        const loadedStores = await fetchStoresUnified(tenantIdData);
        storeNames = loadedStores.map(s => s.name).filter(Boolean);
      } catch (e) {
        console.warn('店舗マスタ取得エラー:', e);
        storeNames = getStoresFromStorage(tenantIdData).map(s => s.name).filter(Boolean);
      }
      setDepartmentsList(storeNames);

      // 🏢 シフト対象スタッフの判定ロジック（飲食・医療・介護・製造・小売など全国全業種に完全適合）
      const HQ_DEPARTMENTS = ['総務部', '総務・管理部', '管理部', '人事部', '経理部', '財務部', '営業部', '企画部', '開発部', 'IT部', '本部', '役員'];
      let filteredShiftUsers = usersList.filter(u => {
        // 1. シフトアクセス権限が明示的に無効化されている場合は除外
        if (u.has_shift_access === false) return false;
        // 2. 店舗が設定されているスタッフは無条件でシフト対象
        if (u.store_name && u.store_name.trim() !== '') return true;
        // 3. パート・アルバイトは店舗未設定でも無条件でシフト対象（単一事業所・店舗なし環境を含む）
        if (u.employment_type === 'part-time') return true;
        // 4. 正社員で明示的に固定勤務制（fixed）または本部・管理部門所属の場合は除外
        if (u.work_schedule_type === 'fixed') return false;
        if (HQ_DEPARTMENTS.includes(u.department || '')) return false;
        // 5. 役員以外で店舗なしの現場・未配属・店舗運営部・看護・介護・製造等はすべてシフト対象として許容
        if (u.role === 'admin' && (!u.department || u.department === '役員')) return false;
        return true;
      });

      // 🛡️ 救済フォールバック：全員が除外されてしまった場合、役員以外を全スタッフ候補として採用
      if (filteredShiftUsers.length === 0 && usersList.length > 0) {
        filteredShiftUsers = usersList.filter(u => u.department !== '役員' && u.has_shift_access !== false);
      }

      setUsers(filteredShiftUsers);

      const { data: shiftsData } = await supabase
        .from('advanced_shifts')
        .select('*')
        .eq('tenant_id', tenantIdData)
        .gte('target_date', startStr)
        .lte('target_date', endStr);
      
      const { data: requestsData } = await supabase
        .from('advanced_shift_requests')
        .select('*')
        .eq('tenant_id', tenantIdData)
        .gte('target_date', startStr)
        .lte('target_date', endStr);

      const targetStore = selectedDepartment === 'all' ? null : selectedDepartment;
      let reqQuery = supabase
        .from('advanced_shift_requirements')
        .select('*')
        .eq('tenant_id', tenantIdData)
        .is('target_date', null);

      if (targetStore) {
        reqQuery = reqQuery.eq('store_name', targetStore);
      } else {
        reqQuery = reqQuery.is('store_name', null);
      }

      const { data: reqsData } = await reqQuery;

      let formattedReqs = reqsData || [];

      // 店舗別レコードがDBにまだない場合、全社共通（store_name IS NULL）を取得試行
      if ((!formattedReqs || formattedReqs.length === 0) && targetStore) {
        const { data: allReqs } = await supabase
          .from('advanced_shift_requirements')
          .select('*')
          .eq('tenant_id', tenantIdData)
          .is('target_date', null)
          .is('store_name', null);
        if (allReqs && allReqs.length > 0) {
          formattedReqs = allReqs;
        } else {
          // ローカルキャッシュフォールバック
          const storeKey = `shift_reqs_${tenantIdData}_${selectedDepartment}`;
          const cached = localStorage.getItem(storeKey);
          if (cached) {
            try {
              const parsed = JSON.parse(cached);
              const formatted: any[] = [];
              const weekdays = parsed['平日'] || [];
              const weekends = parsed['土日'] || [];
              const holidays = parsed['祝日'] || [];
              weekdays.forEach((r: any) => {
                [1, 2, 3, 4, 5].forEach(dow => {
                  formatted.push({
                    day_of_week: dow,
                    role: r.role,
                    required_count: r.count,
                    start_time: `${String(r.startHour).padStart(2, '0')}:00:00`,
                    end_time: `${String(r.endHour).padStart(2, '0')}:00:00`
                  });
                });
              });
              weekends.forEach((r: any) => {
                [0, 6].forEach(dow => {
                  formatted.push({
                    day_of_week: dow,
                    role: r.role,
                    required_count: r.count,
                    start_time: `${String(r.startHour).padStart(2, '0')}:00:00`,
                    end_time: `${String(r.endHour).padStart(2, '0')}:00:00`
                  });
                });
              });
              holidays.forEach((r: any) => {
                formatted.push({
                  day_of_week: 7,
                  role: r.role,
                  required_count: r.count,
                  start_time: `${String(r.startHour).padStart(2, '0')}:00:00`,
                  end_time: `${String(r.endHour).padStart(2, '0')}:00:00`
                });
              });
              if (formatted.length > 0) {
                formattedReqs = formatted;
              }
            } catch (e) {
              console.warn('Store req parse error in fetch:', e);
            }
          }
        }
      }
      setRequirements(formattedReqs);
      
      const { data: empSettingsData } = await supabase.from('shift_employee_settings').select('user_id, default_role').eq('tenant_id', tenantIdData);
      const userRoleMap: Record<string, string> = {};
      (empSettingsData || []).forEach((es: any) => { if (es.default_role) userRoleMap[es.user_id] = es.default_role; });

      const userMap: Record<string, { name: string; department?: string; store_name?: string }> = {};
      (usersList || []).forEach((u: any) => { 
        userMap[u.id] = { name: u.name, department: u.department || '', store_name: u.store_name || '' }; 
      });
      
      const formattedShifts = (shiftsData || []).map((s: any) => ({ 
        ...s, 
        user: { 
          name: userMap[s.user_id]?.name || '不明',
          department: userMap[s.user_id]?.department || '',
          store_name: userMap[s.user_id]?.store_name || ''
        },
        store_name: s.store_name || userMap[s.user_id]?.store_name || userMap[s.user_id]?.department || '',
        status: s.status || 'confirmed' 
      }));
      
      // すでにドラフトまたは確定シフトが割り当てられているユーザー・日付のキーSet
      const assignedKeys = new Set(formattedShifts.map((s: any) => `${s.target_date}_${s.user_id}`));

      // まだシフトが割り当てられていない未処理の希望のみを抽出
      const formattedRequests = (requestsData || [])
        .filter((r: any) => r.available_start_time && r.available_end_time && !assignedKeys.has(`${r.target_date}_${r.user_id}`))
        .map((r: any) => ({
          id: r.id,
          user_id: r.user_id,
          target_date: r.target_date,
          start_time: r.available_start_time,
          end_time: r.available_end_time,
          role: r.preferred_role || userRoleMap[r.user_id] || (rolesData && rolesData.length > 0 ? rolesData[0].name : 'ホール'),
          status: 'request',
          user: { name: userMap[r.user_id] || '不明' }
        }));
      
      setRawRequests(requestsData || []);
      setUserRoleMapState(userRoleMap);
      setShifts([...formattedShifts, ...formattedRequests]);

    } catch (error) {
      console.error('データ取得エラー:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveShift = async () => {
    if (!modalData.target_date || !modalData.user_id || !modalData.start_time || !modalData.end_time || !modalData.role) {
      alert('すべての項目を入力してください');
      return;
    }
    setSaving(true);
    try {
      const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
      
      const [sh, sm] = modalData.start_time.split(':').map(Number);
      const [eh, em] = modalData.end_time.split(':').map(Number);
      if (sh * 60 + sm >= eh * 60 + em) {
        alert('終了時間は開始時間より後に設定してください');
        setSaving(false); return;
      }

      // 勤務先店舗の確定
      const assignedUser = users.find(u => u.id === modalData.user_id);
      const targetStore = modalData.store_name || (selectedDepartment !== 'all' ? selectedDepartment : (assignedUser?.store_name || assignedUser?.department || departmentsList[0] || ''));

      // 🚨 店舗間応援機能が有効な場合：同一日・他店舗へのダブルブッキング防止チェック
      if (enableStoreHelp && modalData.user_id && modalData.target_date) {
        const otherShiftsOnSameDay = shifts.filter(s => 
          s.id !== modalData.id && 
          s.user_id === modalData.user_id && 
          s.target_date === modalData.target_date && 
          s.status !== 'request'
        );

        if (otherShiftsOnSameDay.length > 0) {
          const existing = otherShiftsOnSameDay[0];
          const existingStore = existing.store_name || existing.user?.store_name || existing.user?.department || '他店舗';
          if (existingStore !== targetStore) {
            const staffName = assignedUser?.name || 'スタッフ';
            alert(`⚠️ 【ダブルブッキング防止警告】\n\n${staffName} さんは同日（${modalData.target_date}）に【${existingStore}】で既にシフト（${existing.start_time.substring(0,5)}〜${existing.end_time.substring(0,5)}）が割り当てられています。\n同一日に複数店舗への重複配置はできません。`);
            setSaving(false);
            return;
          }
        }
      }

      if (modalData.id) {
        if (modalData.status === 'request') {
          try {
            const { error: insertError } = await supabase.from('advanced_shifts').insert([{
              tenant_id: tenantIdData,
              user_id: modalData.user_id,
              target_date: modalData.target_date,
              start_time: modalData.start_time,
              end_time: modalData.end_time,
              role: modalData.role,
              store_name: targetStore,
              status: 'confirmed'
            }]);
            if (insertError) throw insertError;
          } catch {
            // store_nameカラムが存在しない場合の安全なフォールバック
            const { error: retryError } = await supabase.from('advanced_shifts').insert([{
              tenant_id: tenantIdData,
              user_id: modalData.user_id,
              target_date: modalData.target_date,
              start_time: modalData.start_time,
              end_time: modalData.end_time,
              role: modalData.role,
              status: 'confirmed'
            }]);
            if (retryError) throw retryError;
          }

          const { error: deleteError } = await supabase.from('advanced_shift_requests').delete().eq('id', modalData.id).eq('tenant_id', tenantIdData);
          if (deleteError) throw deleteError;
        } else {
          try {
            const { error } = await supabase.from('advanced_shifts').update({
              target_date: modalData.target_date,
              start_time: modalData.start_time,
              end_time: modalData.end_time,
              role: modalData.role,
              store_name: targetStore,
              status: modalData.status || 'confirmed'
            }).eq('id', modalData.id).eq('tenant_id', tenantIdData);
            if (error) throw error;
          } catch {
            const { error } = await supabase.from('advanced_shifts').update({
              target_date: modalData.target_date,
              start_time: modalData.start_time,
              end_time: modalData.end_time,
              role: modalData.role,
              status: modalData.status || 'confirmed'
            }).eq('id', modalData.id).eq('tenant_id', tenantIdData);
            if (error) throw error;
          }
        }
      } else {
        try {
          const { error } = await supabase.from('advanced_shifts').insert([{
            tenant_id: tenantIdData,
            user_id: modalData.user_id,
            target_date: modalData.target_date,
            start_time: modalData.start_time,
            end_time: modalData.end_time,
            role: modalData.role,
            store_name: targetStore,
            status: 'confirmed'
          }]);
          if (error) throw error;
        } catch {
          const { error } = await supabase.from('advanced_shifts').insert([{
            tenant_id: tenantIdData,
            user_id: modalData.user_id,
            target_date: modalData.target_date,
            start_time: modalData.start_time,
            end_time: modalData.end_time,
            role: modalData.role,
            status: 'confirmed'
          }]);
          if (error) throw error;
        }
      }
      
      setIsModalOpen(false);
      fetchSettingsAndData();
    } catch (err) {
      console.error(err);
      alert('シフトの保存に失敗しました');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteShift = async (id: string, status?: string) => {
    if (!window.confirm('このシフト（希望）を削除しますか？')) return;
    try {
      const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
      if (status === 'request') {
        let q = supabase.from('advanced_shift_requests').delete().eq('id', id);
        if (tenantIdData) q = q.eq('tenant_id', tenantIdData);
        await q;
      } else {
        let q = supabase.from('advanced_shifts').delete().eq('id', id);
        if (tenantIdData) q = q.eq('tenant_id', tenantIdData);
        await q;
      }
      setIsModalOpen(false);
      fetchSettingsAndData();
    } catch (err) {
      console.error(err);
      alert('削除に失敗しました');
    }
  };

  const handleGenerate = async () => {
    if (!window.confirm('現在の表示期間の希望シフトを元に、AI自動割り当てを実行しますか？\n（実行後、割り当てられたシフトは「未確定（ドラフト）」として配置されます）')) return;
    setIsGenerating(true);
    try {
      const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
      if (!tenantIdData) return;

      const startStr = format(startDate, 'yyyy-MM-dd');
      const endStr = format(endDate, 'yyyy-MM-dd');

      const { data: settingsData } = await supabase.from('shift_settings').select('auto_generation_mode').eq('tenant_id', tenantIdData).maybeSingle();
      const mode = settingsData?.auto_generation_mode || 'equal';
      const { data: empSettings } = await supabase.from('shift_employee_settings').select('*').eq('tenant_id', tenantIdData);

      // 既存のドラフトシフトをクリア（再生成時の二重配置防止）
      await supabase.from('advanced_shifts')
        .delete()
        .eq('tenant_id', tenantIdData)
        .eq('status', 'draft')
        .gte('target_date', startStr)
        .lte('target_date', endStr);

      const { data: rawRequests } = await supabase.from('advanced_shift_requests')
        .select('*').eq('tenant_id', tenantIdData)
        .gte('target_date', startStr).lte('target_date', endStr);
      
      const { data: existingShifts } = await supabase.from('advanced_shifts')
        .select('*').eq('tenant_id', tenantIdData)
        .gte('target_date', startStr).lte('target_date', endStr);

      // 最新の必要枠マスタを取得
      const { data: latestReqs } = await supabase.from('advanced_shift_requirements').select('*').eq('tenant_id', tenantIdData);
      const activeReqs = (latestReqs && latestReqs.length > 0) ? latestReqs : (requirements || []);

      const toInsert: any[] = [];
      const datesToProcess = eachDayOfInterval({ start: startDate, end: endDate });

      for (const targetDay of datesToProcess) {
        const targetDateStr = format(targetDay, 'yyyy-MM-dd');
        const dbDow = targetDay.getDay(); // 0: 日 〜 6: 土

        const generated = generateAutoShift(
          activeReqs, 
          rawRequests || [], 
          existingShifts || [], 
          empSettings || [], 
          targetDateStr, 
          dbDow, 
          mode,
          toInsert
        );
        for (const shift of generated) {
          toInsert.push({ ...shift, tenant_id: tenantIdData, status: 'draft' });
        }
      }

      if (toInsert.length > 0) {
        const { error: insertError } = await supabase.from('advanced_shifts').insert(toInsert);
        if (insertError) throw insertError;
      }
      
      alert(`🎉 AI自動割り当てが完了しました！（${toInsert.length}件のシフトを配置）\nカレンダーで配置状況を確認し、「一括確定」を行ってください。`);
      await fetchSettingsAndData();
    } catch (err) {
      console.error(err);
      alert('自動生成中にエラーが発生しました');
    } finally {
      setIsGenerating(false);
    }
  };

  const handlePublishAll = async () => {
    let startD = startDate;
    let endD = endDate;
    if (displayPeriod === '1day') {
      startD = startOfWeek(baseDate, { weekStartsOn: 1 });
      endD = endOfWeek(baseDate, { weekStartsOn: 1 });
    }
    const periodLabel = displayPeriod === '1day' ? `今週（${format(startD, 'M/d')}〜${format(endD, 'M/d')}）` : '現在の表示期間内';
    if (!window.confirm(`${periodLabel}にある「確定予定（下書き）」のシフトをすべて確定し、従業員に公開しますか？`)) return;
    try {
      const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
      const startStr = format(startD, 'yyyy-MM-dd');
      const endStr = format(endD, 'yyyy-MM-dd');

      const { error } = await supabase.from('advanced_shifts')
        .update({ status: 'confirmed' })
        .eq('tenant_id', tenantIdData)
        .eq('status', 'draft')
        .gte('target_date', startStr)
        .lte('target_date', endStr);
      
      if (error) throw error;
      await fetchSettingsAndData();
      // 🎉 確定完了と同時に確定版カレンダー（店舗貼り出し・印刷用）を自動表示！
      setIsConfirmedCalendarOpen(true);
    } catch (err) {
      console.error(err);
      alert('確定処理に失敗しました');
    }
  };

  const handleUnpublishAll = async () => {
    let startD = startDate;
    let endD = endDate;
    if (displayPeriod === '1day') {
      startD = startOfWeek(baseDate, { weekStartsOn: 1 });
      endD = endOfWeek(baseDate, { weekStartsOn: 1 });
    }
    const periodLabel = displayPeriod === '1day' ? `今週（${format(startD, 'M/d')}〜${format(endD, 'M/d')}）` : `現在の表示期間（${format(startDate, 'M/d')}〜${format(endDate, 'M/d')}）`;
    if (!window.confirm(`${periodLabel}のシフトをすべて「確定予定（下書き）」に戻しますか？\n\n※確定を解除すると、シフトは下書き状態に戻り、再度の手動微調整やAI自動生成、再確定が可能になります。`)) return;
    setIsUnpublishing(true);
    try {
      const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
      const startStr = format(startD, 'yyyy-MM-dd');
      const endStr = format(endD, 'yyyy-MM-dd');

      const { error } = await supabase.from('advanced_shifts')
        .update({ status: 'draft' })
        .eq('tenant_id', tenantIdData)
        .eq('status', 'confirmed')
        .gte('target_date', startStr)
        .lte('target_date', endStr);
      
      if (error) throw error;
      alert('🎉 対象期間のシフトの確定を解除し、下書き（ドラフト）状態に戻しました！');
      fetchSettingsAndData();
    } catch (err) {
      console.error(err);
      alert('確定解除処理に失敗しました');
    } finally {
      setIsUnpublishing(false);
    }
  };

  // 📱 LINE確定シフト送信対象者一覧（確定シフトの抽出・メッセージ生成）
  const lineStaffList: LineStaffSummary[] = useMemo(() => {
    if (!tenantId) return [];
    const linkMap = getAllStaffLineLinkMap(tenantId);
    const startStr = format(startDate, 'yyyy-MM-dd');
    const endStr = format(endDate, 'yyyy-MM-dd');
    const periodLabel = `${format(startDate, 'yyyy年M月d日')} 〜 ${format(endDate, 'M月d日')}`;

    return users.map(u => {
      // 本人の確定シフト（表示期間内）
      const userConfirmedShifts = shifts.filter(s => 
        s.user_id === u.id && 
        s.status === 'confirmed' &&
        s.target_date >= startStr &&
        s.target_date <= endStr
      );

      const isLineLinked = Boolean(linkMap[u.id]);
      const storeNameParam = selectedDepartment === 'all' ? undefined : selectedDepartment;
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://kintai.kap-cocotte.com';
      const calendarPublicUrl = `${origin}/shift/view?tid=${tenantId}${storeNameParam ? `&store=${encodeURIComponent(storeNameParam)}` : ''}&period=${startStr}`;

      const { messageText, shiftCount, totalHours } = formatStaffShiftLineMessage(
        u.name,
        userConfirmedShifts,
        periodLabel,
        storeNameParam,
        calendarPublicUrl,
        tenantId,
        startStr
      );

      return {
        userId: u.id,
        name: u.name,
        storeName: u.store_name,
        isLineLinked,
        shiftCount,
        totalHours,
        messageText
      };
    });
  }, [tenantId, users, shifts, startDate, endDate, selectedDepartment]);

  // 📱 確定シフト LINE一括送信実行ハンドラー
  const handleExecuteLineSend = async () => {
    if (!tenantId) return;
    const linkedRecipients = lineStaffList.filter(s => s.isLineLinked);
    if (linkedRecipients.length === 0) {
      alert('LINE連携済みのスタッフがいません。「シフト要員マスタ」からスタッフのLINE連携を行ってください。');
      return;
    }

    if (!window.confirm(`LINE連携済みのスタッフ【${linkedRecipients.length}名】に、個別の確定シフト通知を一括送信しますか？\n（未連携のスタッフには送信されません）`)) {
      return;
    }

    setIsLineSending(true);
    try {
      const periodLabel = `${format(startDate, 'yyyy年M月d日')} 〜 ${format(endDate, 'M月d日')}`;
      const payload = linkedRecipients.map(r => ({
        userId: r.userId,
        userName: r.name,
        messageText: r.messageText
      }));

      const res = await sendConfirmedShiftsViaLine(tenantId, periodLabel, payload);
      setIsLineSendModalOpen(false);
      setLineSendSuccessMessage(`🎉 ${res.sentCount}名のスタッフへ確定シフトのLINE個別送信が完了しました！`);
      setTimeout(() => setLineSendSuccessMessage(null), 6000);
    } catch (e: any) {
      console.error('LINE send error:', e);
      alert('LINE送信中にエラーが発生しました: ' + (e.message || e));
    } finally {
      setIsLineSending(false);
    }
  };

  // 🚨 緊急ヘルプ募集：当該日時に出勤予定のない空きスタッフ一覧（LINE連携済み）
  const emergencyCandidateStaff = useMemo(() => {
    if (!emergencyHelpTarget || !tenantId) return [];
    const linkMap = getAllStaffLineLinkMap(tenantId);
    const dateStr = emergencyHelpTarget.targetDate;

    // 当日既に出勤シフト（確定またはドラフト）があるスタッフのIDリスト
    const workingUserIds = new Set(
      shifts
        .filter(s => s.target_date === dateStr && s.id !== emergencyHelpTarget.shiftId)
        .map(s => s.user_id)
    );

    return users.filter(u => {
      // 欠員枠の本人を除く
      if (u.id === emergencyHelpTarget.userId) return false;
      // 当日既に出勤している人を除く
      if (workingUserIds.has(u.id)) return false;
      // 店舗縛り（所属店舗または全社）
      if (selectedDepartment !== 'all' && u.store_name && u.store_name !== selectedDepartment) return false;
      return true;
    }).map(u => ({
      ...u,
      isLineLinked: Boolean(linkMap[u.id])
    }));
  }, [emergencyHelpTarget, tenantId, shifts, users, selectedDepartment]);

  // 🚨 緊急代打ヘルプ LINE一括送信実行ハンドラー
  const handleExecuteEmergencySend = async () => {
    if (!tenantId || !emergencyHelpTarget) return;
    const linkedCandidates = emergencyCandidateStaff.filter(s => s.isLineLinked);
    if (linkedCandidates.length === 0) {
      alert('当日出勤予定のない、LINE連携済みのスタッフがいません。');
      return;
    }

    if (!window.confirm(`当日空いているLINE連携スタッフ【${linkedCandidates.length}名】に、緊急代打ヘルプ募集を一斉送信しますか？`)) {
      return;
    }

    setIsEmergencySending(true);
    try {
      const msg = formatEmergencyHelpLineMessage({
        storeName: emergencyHelpTarget.storeName === 'all' ? undefined : emergencyHelpTarget.storeName,
        targetDate: emergencyHelpTarget.targetDate,
        startTime: emergencyHelpTarget.startTime,
        endTime: emergencyHelpTarget.endTime,
        role: emergencyHelpTarget.role,
        rewardNote: emergencyRewardNote,
        tenantId: tenantId
      });

      const res = await sendEmergencyHelpViaLine(
        tenantId,
        {
          targetDate: emergencyHelpTarget.targetDate,
          timeRange: `${emergencyHelpTarget.startTime}〜${emergencyHelpTarget.endTime}`,
          role: emergencyHelpTarget.role,
          messageText: msg
        },
        linkedCandidates.map(c => c.id)
      );

      setIsEmergencyModalOpen(false);
      setIsModalOpen(false);
      setLineSendSuccessMessage(`🚨 空いているスタッフ ${res.sentCount}名へ緊急代打ヘルプのLINE一斉募集を送信しました！`);
      setTimeout(() => setLineSendSuccessMessage(null), 8000);
    } catch (e: any) {
      alert('緊急送信中にエラーが発生しました: ' + (e.message || e));
    } finally {
      setIsEmergencySending(false);
    }
  };

  const handleRebalanceShifts = async () => {
    if (isRebalancing) return;
    setIsRebalancing(true);
    try {
      const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
      if (!tenantIdData) return;

      const { data: empSettingsData } = await supabase
        .from('shift_employee_settings')
        .select('*')
        .eq('tenant_id', tenantIdData);

      // 表示期間内のドラフトシフトのみを対象に平準化
      const draftShifts = shifts.filter(s => s.status === 'draft');
      if (draftShifts.length === 0) {
        alert('現在、調整可能な下書き（ドラフト）シフトがありません。\n先に「⚡ AI自動割り当て」を実行してください。');
        setIsRebalancing(false);
        return;
      }

      const result = rebalanceDraftShifts(
        shifts.filter(s => s.status !== 'request'), // 実働シフト（確定＋ドラフト）
        rawRequests,
        users,
        empSettingsData || []
      );

      if (result.updatedShifts.length === 0) {
        alert('ℹ️ すでに全員のシフトが均等に割り振られているか、希望条件に合致する交代可能な枠がありませんでした。');
        setIsRebalancing(false);
        return;
      }

      // Supabaseの advanced_shifts を更新
      for (const updateItem of result.updatedShifts) {
        const { error: updErr } = await supabase
          .from('advanced_shifts')
          .update({ user_id: updateItem.user_id })
          .eq('id', updateItem.id)
          .eq('tenant_id', tenantIdData);
        if (updErr) throw updErr;
      }

      // レポートメッセージの作成
      const logSummary = result.swapLogs.map(log => 
        `・${format(new Date(log.targetDate), 'M/d(E)', { locale: ja })} ${log.timeRange} [${log.role}]:\n   ${log.fromUserName} ➔ ${log.toUserName} へバトンタッチ`
      ).join('\n');

      const remainingMsg = result.unassignedRemaining === 0 
        ? '🎉 未配置スタッフが0名になり、全員均等になりました！'
        : `⚠️ 残り未配置スタッフ: ${result.unassignedRemaining}名（希望枠の不足等により交代できず）`;

      alert(`⚖️ AI稼働平準化が完了しました！（${result.updatedShifts.length}件のシフトを自動調整）\n\n【交代内容】\n${logSummary}\n\n${remainingMsg}`);

      await fetchSettingsAndData();
    } catch (err: any) {
      console.error('リバランスエラー:', err);
      alert('平準化処理中にエラーが発生しました: ' + (err.message || err));
    } finally {
      setIsRebalancing(false);
    }
  };

  const dateRange = eachDayOfInterval({ start: startDate, end: endDate });

  // 期間内に下書き（draft）シフトが存在するかどうか（＝現在シフト作成・編成中フェーズか）
  const isPeriodDraftMode = useMemo(() => {
    return shifts.some(s => s.status === 'draft');
  }, [shifts]);

  // スタッフ別 稼働バランス集計（公平性・未配置チェック）
  const staffStats = useMemo(() => {
    return users.map(user => {
      // この期間の有効な希望シフト（日付ユニーク）
      const userRequests = rawRequests.filter(r => r.user_id === user.id && r.available_start_time && r.available_end_time);
      const requestedDates = new Set(userRequests.map(r => r.target_date));
      const requestedDays = requestedDates.size;

      // この期間の実働シフト（ドラフト または 確定）
      const userAssignedShifts = shifts.filter(s => s.user_id === user.id && s.status !== 'request');
      const assignedDates = new Set(userAssignedShifts.map(s => s.target_date));
      const assignedDays = assignedDates.size;

      // 仮確定（下書き）と本確定の内訳
      const draftShifts = userAssignedShifts.filter(s => s.status === 'draft');
      const draftDates = new Set(draftShifts.map(s => s.target_date));
      const draftDays = draftDates.size;

      const confirmedShifts = userAssignedShifts.filter(s => s.status === 'confirmed');
      const confirmedDates = new Set(confirmedShifts.map(s => s.target_date));
      const confirmedDays = confirmedDates.size;

      // 省かれた希望日数（希望を出したが枠不足等で採用されなかった日数）
      const omittedDays = Math.max(0, requestedDays - assignedDays);

      // 合計勤務時間
      let totalMinutes = 0;
      userAssignedShifts.forEach(s => {
        if (!s.start_time || !s.end_time) return;
        const [sh, sm] = s.start_time.split(':').map(Number);
        const [eh, em] = s.end_time.split(':').map(Number);
        let diff = (eh * 60 + em) - (sh * 60 + sm);
        if (diff < 0) diff += 24 * 60;
        totalMinutes += diff;
      });
      const totalHours = Math.round((totalMinutes / 60) * 10) / 10;
      const roleName = userRoleMapState[user.id] || (roles[0]?.name || 'ホール');

      let status: 'unassigned' | 'critical_overwork' | 'high_warning' | 'shortage' | 'high' | 'balanced' | 'low' | 'no_request' = 'no_request';
      if (requestedDays > 0 && assignedDays === 0) {
        status = 'unassigned'; // 🚨 未配置（希望を出したのに出番ゼロ！）
      } else if (requestedDays === 0 && assignedDays === 0) {
        status = 'no_request';
      } else if (assignedDays >= 7) {
        status = 'critical_overwork'; // 🚨 労基法違反注意！週7日全勤（法定休日ゼロ）
      } else if (assignedDays === 6) {
        status = 'high_warning'; // ⚠️ 週6日出勤（休日1日のみ・要過密調整）
      } else if (requestedDays >= 3 && assignedDays <= 2) {
        status = 'shortage'; // ⚠️ 最低出勤日数不足！（希望3日以上に対して1〜2日しか入れられていない）
      } else if (requestedDays - assignedDays >= 2 && assignedDays <= 3) {
        status = 'shortage'; // ⚠️ 希望より2日以上削られている不足状態
      } else if (assignedDays === 5) {
        status = 'high'; // 🟡 週5日出勤（週休2日）
      } else if (assignedDays === 3 || assignedDays === 4) {
        status = 'balanced'; // 🟢 適正均等（週3〜4日）
      } else {
        status = 'low'; // 🔵 少なめ（週1〜2日）
      }

      return {
        userId: user.id,
        name: user.name,
        roleName,
        requestedDays,
        assignedDays,
        draftDays,
        confirmedDays,
        omittedDays,
        totalHours,
        status
      };
    }).sort((a, b) => {
      // 🚨 労基法注意（週7日・週6日）や未配置（0日）、最低日数不足など、店長が最優先で調整すべき人を最上部に表示！
      const getPriority = (st: string) => {
        if (st === 'critical_overwork') return 1; // 週7日（最危険・法定休日ゼロ）
        if (st === 'unassigned') return 2; // 未配置0日（要救済）
        if (st === 'high_warning') return 3; // 週6日（休日不足）
        if (st === 'shortage') return 4; // ⚠️ 最低出勤日数不足（希望大幅下回り）
        return 5;
      };
      const pA = getPriority(a.status);
      const pB = getPriority(b.status);
      if (pA !== pB) return pA - pB;
      return a.assignedDays - b.assignedDays;
    });
  }, [users, rawRequests, shifts, userRoleMapState, roles]);

  const unassignedStaffList = useMemo(() => {
    return staffStats.filter(s => s.status === 'unassigned');
  }, [staffStats]);

  // ⚠️ 最低出勤日数不足スタッフ（希望3日以上なのに1〜2日のみ、または希望より2日以上削られている人）
  const shortageStaffList = useMemo(() => {
    return staffStats.filter(s => s.status === 'shortage');
  }, [staffStats]);

  // 🏢 正社員（フルタイム）スタッフの抽出（管理者・正社員）
  const fullTimeEmployees = useMemo(() => {
    return users.filter(u => u.employment_type === 'full-time' || u.role === 'admin' || u.role === 'superadmin');
  }, [users]);

  // 🚨 労基法注意・過密スタッフ（週7日全勤・週6日出勤）の抽出
  const overworkedStaffList = useMemo(() => {
    return staffStats.filter(s => s.status === 'critical_overwork' || s.status === 'high_warning');
  }, [staffStats]);

  // 策B：救済対象スタッフのユーザー情報
  const rescueStaffUser = useMemo(() => {
    if (!rescueStaffId) return null;
    return users.find(u => u.id === rescueStaffId) || null;
  }, [rescueStaffId, users]);

  // 策B：救済対象スタッフの専門職種（店舗設定を最優先）
  const rescueStaffRole = useMemo(() => {
    if (!rescueStaffId) return roles[0]?.name || 'ホール';
    return userRoleMapState[rescueStaffId] || (roles[0]?.name || 'ホール');
  }, [rescueStaffId, userRoleMapState, roles]);

  // 策B：救済対象スタッフの希望日別 救済オプション
  const rescueOptions = useMemo(() => {
    if (!rescueStaffId || !rescueStaffUser) return [];

    const targetRole = rescueStaffRole;
    const startStr = format(startDate, 'yyyy-MM-dd');
    const endStr = format(endDate, 'yyyy-MM-dd');

    // 表示期間内の本人の有効な希望シフト
    const userRequests = rawRequests.filter(r => 
      r.user_id === rescueStaffId &&
      r.available_start_time &&
      r.available_end_time &&
      r.target_date >= startStr &&
      r.target_date <= endStr
    );

    return userRequests.map(req => {
      const dateStr = req.target_date;
      const reqStart = req.available_start_time.substring(0, 5);
      const reqEnd = req.available_end_time.substring(0, 5);

      // 希望時間の算出
      const [sh, sm] = reqStart.split(':').map(Number);
      const [eh, em] = reqEnd.split(':').map(Number);
      let diff = (eh * 60 + em) - (sh * 60 + sm);
      if (diff < 0) diff += 24 * 60;
      const durationHours = Math.round((diff / 60) * 10) / 10;

      // その日の同職種の実働シフト（下書き・確定）
      const sameRoleShifts = shifts.filter(s => 
        s.target_date === dateStr &&
        s.role === targetRole &&
        s.status !== 'request'
      );

      // 本人がすでに入っているか（救済済みなど）
      const isAlreadyAssigned = sameRoleShifts.some(s => s.user_id === rescueStaffId);

      // 同職種で入っている他スタッフの交代候補リスト
      const donorCandidates = sameRoleShifts
        .filter(s => s.user_id !== rescueStaffId)
        .map(s => {
          const stats = staffStats.find(st => st.userId === s.user_id);
          const donorUser = users.find(u => u.id === s.user_id);
          return {
            shiftId: s.id,
            userId: s.user_id,
            userName: donorUser?.name || s.user?.name || '不明',
            startTime: s.start_time.substring(0, 5),
            endTime: s.end_time.substring(0, 5),
            status: s.status, // 'draft' or 'confirmed'
            assignedDays: stats?.assignedDays ?? 1,
            totalHours: stats?.totalHours ?? 0,
          };
        })
        .sort((a, b) => b.assignedDays - a.assignedDays || b.totalHours - a.totalHours);

      return {
        requestId: req.id,
        targetDate: dateStr,
        startTime: reqStart,
        endTime: reqEnd,
        durationHours,
        role: targetRole,
        isAlreadyAssigned,
        sameRoleAssignedCount: sameRoleShifts.length,
        donorCandidates,
      };
    }).sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  }, [rescueStaffId, rescueStaffUser, rescueStaffRole, startDate, endDate, rawRequests, shifts, staffStats, users]);

  // 策B：救済実行ハンドラー（追加 or 交代）
  const handleExecuteRescue = async (
    targetDate: string,
    startTime: string,
    endTime: string,
    role: string,
    donorShiftId?: string,
    donorName?: string
  ) => {
    if (isRescuing || !rescueStaffUser) return;

    const targetDateLabel = format(new Date(targetDate), 'M月d日(E)', { locale: ja });
    const actionDescription = donorShiftId
      ? `${donorName} 様と交代して、${rescueStaffUser.name} 様を配置`
      : `${rescueStaffUser.name} 様を空き枠に追加配置`;

    if (!window.confirm(`【未配置スタッフ救済確認】\n\n対象日: ${targetDateLabel}\n時間帯: ${startTime} 〜 ${endTime}\n専門職種: ${role}\n\n内容: ${actionDescription} しますか？`)) {
      return;
    }

    setIsRescuing(true);
    try {
      const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
      if (!tenantIdData) throw new Error('テナント情報の取得に失敗しました');

      if (donorShiftId) {
        // 交代（バトンタッチ）：既存ドラフトシフトの担当者を救済対象スタッフに更新
        const { error } = await supabase
          .from('advanced_shifts')
          .update({ 
            user_id: rescueStaffUser.id,
            start_time: startTime,
            end_time: endTime
          })
          .eq('id', donorShiftId)
          .eq('tenant_id', tenantIdData);

        if (error) throw error;
        alert(`🎉 交代が完了しました！\n${donorName} 様から ${rescueStaffUser.name} 様へシフトを交代しました。`);
      } else {
        // 新規追加配置：下書き（draft）として配置
        const { error } = await supabase
          .from('advanced_shifts')
          .insert([{
            tenant_id: tenantIdData,
            user_id: rescueStaffUser.id,
            target_date: targetDate,
            start_time: startTime,
            end_time: endTime,
            role: role,
            status: 'draft'
          }]);

        if (error) throw error;
        alert(`🎉 追加配置が完了しました！\n${rescueStaffUser.name} 様を ${targetDateLabel} の下書きシフトに配置しました。`);
      }

      await fetchSettingsAndData();
    } catch (err: any) {
      console.error('救済エラー:', err);
      alert('救済処理中にエラーが発生しました: ' + (err.message || err));
    } finally {
      setIsRescuing(false);
    }
  };

  // 🏢 正社員シフト先入れ：クイック時間パレット定義（早番・中番・遅番・通し）
  const PRESET_TIME_SLOTS = [
    { label: '早番', start: '09:00', end: '18:00', badge: 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100' },
    { label: '中番', start: '11:00', end: '20:00', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100' },
    { label: '遅番', start: '14:00', end: '23:00', badge: 'bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100' },
    { label: '通し', start: '09:00', end: '21:00', badge: 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100' },
  ];

  // 🏢 正社員日別個別エディタを開く（実際の日付・既存シフトをロード）
  const handleOpenStaffPresetModal = () => {
    const dates = eachDayOfInterval({ start: startDate, end: endDate });
    const nextConfigs: Record<string, Record<string, { isOff: boolean; startTime: string; endTime: string }>> = { ...staffDateConfigs };

    fullTimeEmployees.forEach((emp, empIdx) => {
      if (!nextConfigs[emp.id]) {
        nextConfigs[emp.id] = {};
      }
      dates.forEach((d, dIdx) => {
        const dStr = format(d, 'yyyy-MM-dd');
        if (!nextConfigs[emp.id][dStr]) {
          // 既存のカレンダー上の実働シフト（確定・ドラフト）があれば初期値に採用
          const existing = shifts.find(s => s.user_id === emp.id && s.target_date === dStr && s.status !== 'request');
          if (existing) {
            nextConfigs[emp.id][dStr] = {
              isOff: false,
              startTime: existing.start_time.substring(0, 5),
              endTime: existing.end_time.substring(0, 5)
            };
          } else {
            // 初期値：週休2日を適度に分散（社員ごとに公休日をずらす）
            const offDayIndex1 = (empIdx * 2) % dates.length;
            const offDayIndex2 = (empIdx * 2 + 1) % dates.length;
            const isOff = dIdx === offDayIndex1 || dIdx === offDayIndex2;
            nextConfigs[emp.id][dStr] = {
              isOff,
              startTime: '09:00',
              endTime: '18:00'
            };
          }
        }
      });
    });

    setStaffDateConfigs(nextConfigs);
    if ((!selectedStaffId || !fullTimeEmployees.some(e => e.id === selectedStaffId)) && fullTimeEmployees.length > 0) {
      setSelectedStaffId(fullTimeEmployees[0].id);
    }
    setIsStaffPresetModalOpen(true);
  };

  // 🏢 日別の公休トグル
  const toggleStaffDateOff = (empId: string, dateStr: string) => {
    setStaffDateConfigs(prev => {
      const empConfig = prev[empId] || {};
      const current = empConfig[dateStr] || { isOff: false, startTime: '09:00', endTime: '18:00' };
      return {
        ...prev,
        [empId]: {
          ...empConfig,
          [dateStr]: {
            ...current,
            isOff: !current.isOff
          }
        }
      };
    });
  };

  // 🏢 日別のクイック時間パレット適用
  const setStaffDateSlot = (empId: string, dateStr: string, start: string, end: string) => {
    setStaffDateConfigs(prev => {
      const empConfig = prev[empId] || {};
      return {
        ...prev,
        [empId]: {
          ...empConfig,
          [dateStr]: {
            isOff: false,
            startTime: start,
            endTime: end
          }
        }
      };
    });
  };

  // 🏢 日別の時間直接変更
  const updateStaffDateTimeField = (empId: string, dateStr: string, field: 'startTime' | 'endTime', val: string) => {
    setStaffDateConfigs(prev => {
      const empConfig = prev[empId] || {};
      const current = empConfig[dateStr] || { isOff: false, startTime: '09:00', endTime: '18:00' };
      return {
        ...prev,
        [empId]: {
          ...empConfig,
          [dateStr]: {
            ...current,
            [field]: val
          }
        }
      };
    });
  };

  // 🏢 選択中社員の全出勤日を同じ時間帯に一括設定
  const applyTimeToAllDays = (empId: string, start: string, end: string) => {
    const dates = eachDayOfInterval({ start: startDate, end: endDate });
    setStaffDateConfigs(prev => {
      const empConfig = prev[empId] || {};
      const updated: Record<string, { isOff: boolean; startTime: string; endTime: string }> = { ...empConfig };
      dates.forEach(d => {
        const dStr = format(d, 'yyyy-MM-dd');
        const cur = updated[dStr] || { isOff: false, startTime: start, endTime: end };
        updated[dStr] = {
          ...cur,
          startTime: start,
          endTime: end
        };
      });
      return {
        ...prev,
        [empId]: updated
      };
    });
  };

  // 🏢 日別 正社員出勤人数の集計マップ（日付文字列 -> 出勤人数）
  const dateStaffCountsMap = useMemo(() => {
    const counts: Record<string, number> = {};
    const dates = eachDayOfInterval({ start: startDate, end: endDate });
    dates.forEach(d => {
      const dStr = format(d, 'yyyy-MM-dd');
      let count = 0;
      fullTimeEmployees.forEach(emp => {
        const conf = staffDateConfigs[emp.id]?.[dStr];
        if (conf && !conf.isOff) {
          count++;
        }
      });
      counts[dStr] = count;
    });
    return counts;
  }, [fullTimeEmployees, staffDateConfigs, startDate, endDate]);

  // 🏢 正社員シフト先入れの実行（実際の日付・個別時間帯を確定枠として一括保存）
  const handlePresetFullTimeEmployees = async () => {
    if (fullTimeEmployees.length === 0) {
      alert('正社員（フルタイム）として登録されているスタッフがいません。\n「従業員シフト設定」で雇用区分を「正社員」に設定してください。');
      return;
    }

    setIsPresetting(true);
    try {
      const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
      if (!tenantIdData) throw new Error('テナント情報の取得に失敗しました');

      const datesToProcess = eachDayOfInterval({ start: startDate, end: endDate });
      const startStr = format(startDate, 'yyyy-MM-dd');
      const endStr = format(endDate, 'yyyy-MM-dd');

      // 既存の正社員の当該期間シフトを一旦クリア（上書き更新）
      const empIds = fullTimeEmployees.map(e => e.id);
      const { error: delErr } = await supabase
        .from('advanced_shifts')
        .delete()
        .eq('tenant_id', tenantIdData)
        .in('user_id', empIds)
        .gte('target_date', startStr)
        .lte('target_date', endStr);
      if (delErr) throw delErr;

      const toInsert: any[] = [];
      for (const emp of fullTimeEmployees) {
        const empRole = userRoleMapState[emp.id] || roles[0]?.name || 'ホール';
        const empConfigs = staffDateConfigs[emp.id] || {};

        for (const day of datesToProcess) {
          const dateStr = format(day, 'yyyy-MM-dd');
          const dayConf = empConfigs[dateStr];
          // 公休なら登録しない（公休＝出勤なし）
          if (!dayConf || dayConf.isOff) continue;

          toInsert.push({
            tenant_id: tenantIdData,
            user_id: emp.id,
            target_date: dateStr,
            start_time: dayConf.startTime,
            end_time: dayConf.endTime,
            role: empRole,
            status: 'draft' // 正社員の骨組みも、シフト公開前は確定予定（下書き）として配置
          });
        }
      }

      if (toInsert.length > 0) {
        const { error: insErr } = await supabase.from('advanced_shifts').insert(toInsert);
        if (insErr) throw insErr;
      }

      alert(`🎉 正社員 ${fullTimeEmployees.length}名 の日付別シフト（出勤計 ${toInsert.length}件）を確定予定（下書き）として先入れ配置しました！\n\n続いて「⚡ 自動割り当て」を実行すれば、残りの空き枠にバイトが綺麗に埋まります。\n最終調整後に「一括確定」で全員一斉に確定公開できます。`);
      setIsStaffPresetModalOpen(false);
      await fetchSettingsAndData();
    } catch (err: any) {
      console.error('Preset full-time error:', err);
      alert('正社員シフトの配置に失敗しました: ' + (err.message || ''));
    } finally {
      setIsPresetting(false);
    }
  };

  const movePeriod = (dir: 1 | -1) => {
    if (displayPeriod === '1day') {
      setBaseDate(addDays(baseDate, dir * 1));
    } else if (displayPeriod === '1week') {
      setBaseDate(addDays(baseDate, dir * 7));
    } else if (displayPeriod === '2weeks') {
      setBaseDate(addDays(baseDate, dir * 14));
    } else if (displayPeriod === 'half_month') {
      const day = baseDate.getDate();
      const currentYear = baseDate.getFullYear();
      const currentMonth = baseDate.getMonth();
      if (dir === 1) {
        if (day <= 15) {
          setBaseDate(new Date(currentYear, currentMonth, 16));
        } else {
          setBaseDate(new Date(currentYear, currentMonth + 1, 1));
        }
      } else {
        if (day > 15) {
          setBaseDate(new Date(currentYear, currentMonth, 1));
        } else {
          setBaseDate(new Date(currentYear, currentMonth - 1, 16));
        }
      }
    } else {
      const currentYear = baseDate.getFullYear();
      const currentMonth = baseDate.getMonth();
      setBaseDate(new Date(currentYear, currentMonth + dir, 1));
    }
  };

  const openCellModal = (userId: string, roleName: string, dateStr: string) => {
    setModalData({
      user_id: userId,
      role: roleName,
      target_date: dateStr,
      start_time: '10:00',
      end_time: '15:00'
    });
    setIsModalOpen(true);
  };

  const openEditModal = (shift: Shift) => {
    setModalData({
      id: shift.id,
      user_id: shift.user_id,
      role: shift.role,
      target_date: shift.target_date,
      start_time: shift.start_time.substring(0, 5),
      end_time: shift.end_time.substring(0, 5),
      status: shift.status
    });
    setIsModalOpen(true);
  };

  // 🎨 役割カラー検索マップ
  const roleColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    roles.forEach(r => { map[r.name] = r.color; });
    return map;
  }, [roles]);

  // 🎨 営業時間フォーカス時間軸レンジ算出（データに深夜・早朝があれば自動拡張して見切れゼロ）
  const timelineWindow = useMemo(() => {
    let minH = timelineRange === 'daytime' ? 9 : timelineRange === 'business' ? 7 : 0;
    let maxH = timelineRange === 'daytime' ? 22 : timelineRange === 'business' ? 23 : 24;
    if (timelineRange !== 'full') {
      shifts.forEach(s => {
        if (!s.start_time || !s.end_time) return;
        const sh = parseInt(s.start_time.split(':')[0], 10);
        const eh = parseInt(s.end_time.split(':')[0], 10);
        const em = parseInt(s.end_time.split(':')[1] || '0', 10);
        const endCeil = em > 0 ? eh + 1 : eh;
        if (!isNaN(sh) && sh < minH) minH = Math.max(0, sh);
        if (!isNaN(endCeil) && endCeil > maxH) maxH = Math.min(24, endCeil);
      });
    }
    const hours = Array.from({ length: Math.max(1, maxH - minH) }, (_, idx) => minH + idx);
    return { startHour: minH, endHour: maxH, totalMinutes: Math.max(60, (maxH - minH) * 60), hours };
  }, [timelineRange, shifts]);

  // 🎨 フィルタ済みスタッフ一覧（店舗・役割・氏名検索）
  const filteredMatrixUsers = useMemo(() => {
    const q = staffSearchQuery.trim().toLowerCase();
    return users.filter(u => {
      if (selectedDepartment !== 'all') {
        const userStore = u.store_name || u.department;
        const hasShiftInStore = shifts.some(s =>
          s.user_id === u.id &&
          (s.store_name || s.user?.store_name || s.user?.department) === selectedDepartment
        );
        if (userStore !== selectedDepartment && !(enableStoreHelp && hasShiftInStore)) return false;
      }
      if (selectedRoleFilter !== 'all') {
        const defaultRole = userRoleMapState[u.id] || roles[0]?.name;
        const hasShiftInRole = shifts.some(s => s.user_id === u.id && s.role === selectedRoleFilter);
        if (defaultRole !== selectedRoleFilter && !hasShiftInRole) return false;
      }
      if (q) {
        const nameMatch = (u.name || '').toLowerCase().includes(q);
        const deptMatch = (u.store_name || u.department || '').toLowerCase().includes(q);
        if (!nameMatch && !deptMatch) return false;
      }
      return true;
    });
  }, [users, selectedDepartment, selectedRoleFilter, staffSearchQuery, shifts, enableStoreHelp, userRoleMapState, roles]);

  // 🎨 日別の出勤人数・不足人数サマリー（マトリクスヘッダー＆タイムライン日付ジャンプバー用）
  const daySummaryMap = useMemo(() => {
    const map: Record<string, { assignedStaffCount: number; shiftCount: number; shortageCount: number; requestCount: number }> = {};
    dateRange.forEach(d => {
      const dStr = format(d, 'yyyy-MM-dd');
      const dow = d.getDay();
      const dayShifts = shifts.filter(s => {
        if (s.target_date !== dStr) return false;
        if (selectedRoleFilter !== 'all' && s.role !== selectedRoleFilter) return false;
        if (selectedDepartment !== 'all') {
          const shiftStore = s.store_name || s.user?.store_name || s.user?.department;
          const userStore = s.user?.store_name || s.user?.department;
          if (enableStoreHelp ? shiftStore !== selectedDepartment : userStore !== selectedDepartment) return false;
        }
        return true;
      });
      const assigned = dayShifts.filter(s => s.status !== 'request');
      const reqOnly = dayShifts.filter(s => s.status === 'request');
      const uniqueStaff = new Set(assigned.map(s => s.user_id));

      let totalShortage = 0;
      const targetRoles = selectedRoleFilter === 'all' ? roles : roles.filter(r => r.name === selectedRoleFilter);
      targetRoles.forEach(role => {
        const roleReqs = requirements.filter(r => r.day_of_week === dow && r.role === role.name);
        const roleAssigned = assigned.filter(s => s.role === role.name);
        let maxRoleShort = 0;
        for (let h = 0; h < 24; h++) {
          let reqC = 0;
          roleReqs.forEach(req => {
            if (!req.start_time || !req.end_time) return;
            const [sh] = req.start_time.split(':').map(Number);
            const [eh, em] = req.end_time.split(':').map(Number);
            const endH = em > 0 ? eh : eh - 1;
            if (h >= sh && h <= endH) reqC += req.required_count || 0;
          });
          if (reqC <= 0) continue;
          let actC = 0;
          roleAssigned.forEach(s => {
            if (!s.start_time || !s.end_time) return;
            const [sh] = s.start_time.split(':').map(Number);
            const [eh, em] = s.end_time.split(':').map(Number);
            const endH = em > 0 ? eh : eh - 1;
            if (h >= sh && h <= endH) actC++;
          });
          if (reqC - actC > maxRoleShort) maxRoleShort = reqC - actC;
        }
        totalShortage += maxRoleShort;
      });

      map[dStr] = {
        assignedStaffCount: uniqueStaff.size,
        shiftCount: assigned.length,
        shortageCount: totalShortage,
        requestCount: reqOnly.length
      };
    });
    return map;
  }, [dateRange, shifts, requirements, roles, selectedDepartment, selectedRoleFilter, enableStoreHelp]);

  return (
    <div className="min-h-screen bg-slate-50 p-3 sm:p-5 font-sans text-slate-800">
      <div className="max-w-[1680px] mx-auto">
        {lineSendSuccessMessage && (
          <div className="mb-4 p-4 bg-emerald-50 border border-emerald-300 text-emerald-900 rounded-2xl flex items-center justify-between shadow-sm animate-in fade-in">
            <div className="flex items-center gap-2.5">
              <Sparkles className="w-5 h-5 text-emerald-600 shrink-0" />
              <span className="font-bold text-sm">{lineSendSuccessMessage}</span>
            </div>
            <button 
              onClick={() => setLineSendSuccessMessage(null)} 
              className="text-emerald-600 hover:text-emerald-800 p-1 hover:bg-emerald-100 rounded-lg transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {/* 🧭 メインヘッダー（視覚階層を整理した超スッキリ2段構成） */}
        <div className="bg-white p-3.5 rounded-2xl shadow-xs border border-slate-200 mb-3 space-y-3">
          {/* 1段目：タイトル ＆ 表示モード切替（一覧表 / 時間軸） ＆ 期間ナビ ＆ AppSwitcher */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 pb-2.5 border-b border-slate-100">
            <div className="flex flex-wrap items-center gap-2.5">
              <button 
                onClick={() => navigate('/shift/admin')} 
                className="p-2 hover:bg-slate-100 rounded-xl transition text-slate-600 cursor-pointer shrink-0"
                title="ダッシュボードへ戻る"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-black shrink-0 shadow-2xs">
                  <Calendar className="w-4 h-4" />
                </div>
                <h1 className="text-lg sm:text-xl font-black text-slate-800 tracking-tight whitespace-nowrap">
                  シフト表
                </h1>
              </div>

              {/* 📊 一覧マトリクス表 / ⏱️ 時間軸タイムライン ワンクリック切替 */}
              <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 ml-1">
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('matrix');
                    setFocusedTimelineDate(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-black flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
                    viewMode === 'matrix'
                      ? 'bg-white text-indigo-700 shadow-xs ring-1 ring-indigo-200'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                  <span>一覧表（全体）</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('timeline')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-black flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
                    viewMode === 'timeline'
                      ? 'bg-white text-indigo-700 shadow-xs ring-1 ring-indigo-200'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <AlignLeft className="w-3.5 h-3.5 shrink-0" />
                  <span>時間軸（詳細）</span>
                </button>
              </div>
            </div>

            {/* 右側：期間送り ＆ 期間単位 ＆ AppSwitcher */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="flex items-center bg-slate-100 rounded-xl p-1 border border-slate-200">
                <button 
                  onClick={() => movePeriod(-1)} 
                  className="p-1.5 hover:bg-white rounded-lg text-slate-600 transition cursor-pointer" 
                  title="前の期間へ"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button 
                  onClick={() => setBaseDate(new Date())}
                  className="px-2.5 py-1 text-xs font-bold text-slate-600 hover:text-indigo-600 hover:bg-white rounded-lg transition cursor-pointer whitespace-nowrap shrink-0"
                  title="今日（今期）に戻る"
                >
                  今日
                </button>
                <span className="font-black text-xs sm:text-sm px-2.5 min-w-[165px] text-center text-slate-800 whitespace-nowrap">
                  {format(startDate, 'yyyy年M月d日')} 〜 {format(endDate, 'M月d日')}
                </span>
                <button 
                  onClick={() => movePeriod(1)} 
                  className="p-1.5 hover:bg-white rounded-lg text-slate-600 transition cursor-pointer" 
                  title="次の期間へ"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <select
                value={displayPeriod}
                onChange={(e) => {
                  const nextVal = e.target.value as any;
                  setDisplayPeriod(nextVal);
                  if (nextVal === '1day') setViewMode('timeline');
                }}
                className="h-[36px] bg-white border border-slate-300 rounded-xl px-2.5 text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
                title="表示する期間を切り替えます"
              >
                <option value="half_month">半月（1〜15日/16〜末日）</option>
                <option value="1week">1週間（週単位）</option>
                <option value="2weeks">2週間（14日間）</option>
                <option value="1month">1ヶ月（月単位）</option>
                <option value="1day">1日（日別詳細）</option>
              </select>

              <AppSwitcher currentApp="shift" role="admin" />
            </div>
          </div>

          {/* 2段目：アクションバー（主役ボタン2つを強調し、補助操作は目に優しい白枠ベースで整理） */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* 左：作成・配置アクション */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button 
                onClick={handleGenerate}
                disabled={isGenerating}
                className="h-[38px] px-3.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl flex items-center gap-1.5 transition shadow-xs font-black disabled:opacity-50 cursor-pointer shrink-0 whitespace-nowrap text-xs"
                title="社員枠を崩さず、空いている枠にAIがバイトの希望を自動割り当てします"
              >
                {isGenerating ? (
                  <div className="animate-spin w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full shrink-0" />
                ) : (
                  <Wand2 className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>AI自動割り当て</span>
              </button>

              <button 
                onClick={handleOpenStaffPresetModal}
                className="h-[38px] px-3 bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 rounded-xl flex items-center gap-1.5 transition font-bold cursor-pointer shrink-0 whitespace-nowrap text-xs"
                title="正社員スタッフのシフトを日付ごとに先入れ調整します"
              >
                <Briefcase className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>正社員先入れ</span>
              </button>

              <button 
                onClick={() => {
                  setModalData({ target_date: format(baseDate, 'yyyy-MM-dd'), role: roles[0]?.name || 'ホール', start_time: '10:00', end_time: '15:00', user_id: users[0]?.id });
                  setIsModalOpen(true);
                }}
                className="h-[38px] px-3 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl flex items-center gap-1.5 transition font-bold cursor-pointer shrink-0 whitespace-nowrap text-xs"
                title="個別のシフトを手動で1件追加登録します"
              >
                <Plus className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                <span>＋ シフト追加</span>
              </button>
            </div>

            {/* 右：確定公開・配信・印刷アクション */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button 
                onClick={handlePublishAll}
                className="h-[38px] px-3.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl flex items-center gap-1.5 transition shadow-xs font-black cursor-pointer shrink-0 whitespace-nowrap text-xs"
                title="仕上がった下書きシフトを確定し、スタッフのスマホマイページへ本番公開します"
              >
                <Save className="w-3.5 h-3.5 shrink-0" />
                <span>✓ 一括確定・公開</span>
              </button>

              <button 
                onClick={() => {
                  if (lineStaffList.length > 0) {
                    setSelectedPreviewStaffId(lineStaffList[0].userId);
                  }
                  setIsLineSendModalOpen(true);
                }}
                className="h-[38px] px-3 bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-300 rounded-xl flex items-center gap-1.5 transition font-bold cursor-pointer shrink-0 whitespace-nowrap text-xs"
                title="確定したシフトを各スタッフの公式LINE宛てに個別一括送信します"
              >
                <MessageSquare className="w-3.5 h-3.5 text-[#06C755] shrink-0" />
                <span>LINE配信</span>
                <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded-full font-black">
                  {lineStaffList.filter(s => s.isLineLinked).length}名
                </span>
              </button>

              <button 
                onClick={() => {
                  setEmergencyHelpTarget({
                    shiftId: 'emergency_broadcast',
                    userId: 'broadcast_all',
                    targetDate: format(baseDate, 'yyyy-MM-dd'),
                    startTime: '18:00',
                    endTime: '22:00',
                    role: roles[0]?.name || 'ホール',
                    storeName: selectedDepartment !== 'all' ? selectedDepartment : (departmentsList[0] || '全店舗')
                  });
                  setIsEmergencyModalOpen(true);
                }}
                className="h-[38px] px-3 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 rounded-xl flex items-center gap-1.5 transition font-bold cursor-pointer shrink-0 whitespace-nowrap text-xs"
                title="人員不足・欠勤時にスタッフ全員の公式LINE宛てに緊急ヘルプ募集を一斉配信します"
              >
                <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                <span>緊急募集</span>
              </button>

              <button 
                onClick={() => setIsConfirmedCalendarOpen(true)}
                className="h-[38px] px-3 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl flex items-center gap-1.5 transition font-bold cursor-pointer shrink-0 whitespace-nowrap text-xs"
                title="確定済みの完成シフトを一覧表示し、店舗貼り出し用にA4横で印刷できます"
              >
                <Printer className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                <span>印刷</span>
              </button>

              <button 
                onClick={handleUnpublishAll}
                disabled={isUnpublishing}
                className="h-[38px] px-2.5 bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 rounded-xl flex items-center gap-1 transition font-bold cursor-pointer disabled:opacity-50 shrink-0 whitespace-nowrap text-xs"
                title="確定済みのシフトを未確定の下書き（ドラフト）に戻し、再調整を可能にします"
              >
                {isUnpublishing ? (
                  <div className="animate-spin w-3.5 h-3.5 border-2 border-slate-300 border-t-slate-600 rounded-full shrink-0" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                )}
                <span>確定解除</span>
              </button>

              <button
                onClick={() => setIsHelpOpen(true)}
                className="h-[38px] px-2.5 bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 rounded-xl flex items-center gap-1 transition font-bold cursor-pointer shrink-0 whitespace-nowrap text-xs"
                title="シフト作成の流れ・機能の違いを見る"
              >
                <HelpCircle className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span className="hidden sm:inline">ガイド</span>
              </button>
            </div>
          </div>

          {/* 3段目：コンパクト統合フィルタバー（店舗・役割・検索・希望表示・作成手順） */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* 店舗選択（複数店舗がある場合のみ選択チップ、なければ設定リンクのみ） */}
              {departmentsList.length > 0 && (
                <div className="flex items-center gap-1 mr-1 pr-2 border-r border-slate-200">
                  <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <button
                    onClick={() => setSelectedDepartment('all')}
                    className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer whitespace-nowrap shrink-0 ${
                      selectedDepartment === 'all' ? 'bg-slate-800 text-white' : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                    }`}
                  >
                    全店舗 ({users.length})
                  </button>
                  {departmentsList.map(storeName => {
                    const cnt = users.filter(u => u.store_name === storeName || (!u.store_name && u.department === storeName)).length;
                    const isSel = selectedDepartment === storeName;
                    return (
                      <button
                        key={storeName}
                        onClick={() => setSelectedDepartment(storeName)}
                        className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer whitespace-nowrap shrink-0 ${
                          isSel ? 'bg-slate-800 text-white' : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                        }`}
                      >
                        {storeName} ({cnt})
                      </button>
                    );
                  })}
                </div>
              )}

              {/* 役割フィルタチップ */}
              <div className="flex items-center flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setSelectedRoleFilter('all')}
                  className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer whitespace-nowrap shrink-0 ${
                    selectedRoleFilter === 'all' ? 'bg-indigo-600 text-white shadow-2xs' : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                  }`}
                >
                  全役割
                </button>
                {roles.map(r => (
                  <button
                    key={r.name}
                    type="button"
                    onClick={() => setSelectedRoleFilter(r.name)}
                    className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                      selectedRoleFilter === r.name
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'bg-white border border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: selectedRoleFilter === r.name ? '#fff' : r.color }} />
                    <span>{r.name}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* 右側：スタッフ検索 ＆ 希望表示ON/OFF ＆ 作成手順トグル */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={staffSearchQuery}
                  onChange={(e) => setStaffSearchQuery(e.target.value)}
                  placeholder="スタッフ名で絞り込み..."
                  className="pl-8 pr-7 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:bg-white w-40 sm:w-44"
                />
                {staffSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setStaffSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowRequestsOverlay(v => !v)}
                className={`px-2.5 py-1 rounded-lg font-bold border transition flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                  showRequestsOverlay
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                    : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
                }`}
                title="従業員から提出された未採用の希望シフトの表示/非表示を切り替えます"
              >
                {showRequestsOverlay ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span>希望表示</span>
              </button>

              <button
                type="button"
                onClick={() => setShowFlowGuide(v => !v)}
                className="px-2.5 py-1 rounded-lg font-bold text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 border border-transparent hover:border-indigo-100 transition cursor-pointer whitespace-nowrap shrink-0"
              >
                {showFlowGuide ? '作成手順を隠す ▲' : '作成手順 ▼'}
              </button>

              {enableStoreHelp && (
                <span className="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold flex items-center gap-1 whitespace-nowrap shrink-0">
                  <ArrowRightLeft className="w-3 h-3" />
                  <span>応援ON</span>
                </span>
              )}
            </div>
          </div>

          {/* 折りたたみ式：シフト作成の4ステップ手順ガイド */}
          {showFlowGuide && (
            <div className="bg-indigo-50/70 border border-indigo-100 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center flex-wrap gap-1.5 text-slate-700 font-bold">
                <span className="bg-indigo-600 text-white px-2 py-0.5 rounded text-[10px]">手順</span>
                <span className="bg-white px-2 py-0.5 rounded border border-indigo-200">1. 正社員先入れ</span>
                <span className="text-slate-400">➔</span>
                <span className="bg-white px-2 py-0.5 rounded border border-amber-200 text-amber-800">2. AI自動割り当て</span>
                <span className="text-slate-400">➔</span>
                <span className="bg-white px-2 py-0.5 rounded border border-rose-200 text-rose-700">3. 不足枠をクリック調整</span>
                <span className="text-slate-400">➔</span>
                <span className="bg-white px-2 py-0.5 rounded border border-emerald-200 text-emerald-700">4. 一括確定・公開 ＆ LINE配信</span>
              </div>
              <button
                type="button"
                onClick={() => navigate('/shift/admin/settings')}
                className="text-indigo-600 hover:underline font-bold cursor-pointer whitespace-nowrap shrink-0"
              >
                シフト設定 ≫
              </button>
            </div>
          )}
        </div>

        {/* 🚨 未配置スタッフ（出勤ゼロ）警告アラートバナー */}
        {unassignedStaffList.length > 0 && (
          <div className="mb-4 bg-rose-50 border-2 border-rose-300 rounded-2xl p-4 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-start md:items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500 text-white flex items-center justify-center shrink-0 shadow-md">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-black bg-rose-600 text-white px-2 py-0.5 rounded-full uppercase tracking-wider">
                    店長チェック必須
                  </span>
                  <span className="text-xs font-bold text-rose-800 bg-white border border-rose-200 px-2 py-0.5 rounded-md flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-rose-600" />
                    対象期間: {format(startDate, 'M/d(E)', { locale: ja })}〜{format(endDate, 'M/d(E)', { locale: ja })}
                  </span>
                  <h3 className="font-black text-rose-900 text-base">
                    希望を出したのに【一度も割り当てられていないスタッフ】が {unassignedStaffList.length}名 います！
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-1.5">
                  {unassignedStaffList.map(st => (
                    <button 
                      key={st.userId}
                      onClick={() => setRescueStaffId(st.userId)}
                      className="inline-flex items-center gap-1.5 bg-white hover:bg-rose-100 border border-rose-300 text-rose-900 px-3 py-1 rounded-xl text-xs font-bold shadow-xs transition-all cursor-pointer hover:scale-105"
                      title="クリックしてこのスタッフの救済アシストを開く"
                    >
                      <User className="w-3.5 h-3.5 text-rose-600" />
                      <span>{st.name}</span>
                      <span className="text-[11px] bg-rose-600 text-white font-black px-1.5 py-0.2 rounded-md">救済 ≫</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 self-start md:self-center shrink-0">
              <button 
                onClick={handleRebalanceShifts}
                disabled={isRebalancing}
                className="bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold px-3.5 py-2.5 rounded-xl transition-all shadow-sm hover:shadow cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
              >
                <Scale className={`w-4 h-4 ${isRebalancing ? 'animate-spin' : ''}`} />
                <span>{isRebalancing ? '平準化中...' : '⚡ AIで未配置を自動解消'}</span>
              </button>
              <button 
                onClick={() => setIsWorkloadPanelOpen(true)}
                className="bg-white hover:bg-rose-50 text-rose-800 border border-rose-200 text-xs font-bold px-3 py-2.5 rounded-xl transition-all shadow-xs cursor-pointer flex items-center gap-1"
              >
                <Users className="w-3.5 h-3.5 text-rose-600" />
                バランス盤
              </button>
            </div>
          </div>
        )}

        {/* 🚨 労基法注意（週6〜7日出勤・法定休日不足）警告アラートバナー */}
        {overworkedStaffList.length > 0 && (
          <div className="mb-4 bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-start md:items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-md">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-black bg-amber-600 text-white px-2 py-0.5 rounded-full uppercase tracking-wider">
                    労基法注意・休日不足
                  </span>
                  <span className="text-xs font-bold text-amber-900 bg-white border border-amber-300 px-2 py-0.5 rounded-md flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-amber-600" />
                    対象期間: {format(startDate, 'M/d(E)', { locale: ja })}〜{format(endDate, 'M/d(E)', { locale: ja })}
                  </span>
                  <h3 className="font-black text-amber-950 text-base">
                    【週6〜7日出勤（週休1日以下）】の過密スタッフが {overworkedStaffList.length}名 います！
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-1.5">
                  {overworkedStaffList.map(st => (
                    <span 
                      key={st.userId}
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold shadow-xs ${
                        st.assignedDays >= 7 
                          ? 'bg-rose-600 text-white font-black animate-pulse' 
                          : 'bg-white border border-amber-300 text-amber-900'
                      }`}
                    >
                      <User className={`w-3.5 h-3.5 ${st.assignedDays >= 7 ? 'text-white' : 'text-amber-600'}`} />
                      <span>{st.name}</span>
                      <span className="text-[11px] opacity-90">
                        ({st.assignedDays >= 7 ? '🚨 週7日全勤・休日ゼロ！' : '⚠️ 週6日出勤・休日1日'})
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 self-start md:self-center shrink-0">
              <button 
                onClick={handleRebalanceShifts}
                disabled={isRebalancing}
                className="bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold px-3.5 py-2.5 rounded-xl transition-all shadow-sm hover:shadow cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                title="過密スタッフの枠を未配置・少なめスタッフへ安全にバトンタッチして休日を作ります"
              >
                <Scale className={`w-4 h-4 ${isRebalancing ? 'animate-spin' : ''}`} />
                <span>{isRebalancing ? '平準化中...' : '⚖️ AIで過密を平準化（休日作成）'}</span>
              </button>
              <button 
                onClick={() => setIsWorkloadPanelOpen(true)}
                className="bg-white hover:bg-amber-50 text-amber-900 border border-amber-300 text-xs font-bold px-3 py-2.5 rounded-xl transition-all shadow-xs cursor-pointer flex items-center gap-1"
              >
                <Users className="w-3.5 h-3.5 text-amber-700" />
                バランス盤
              </button>
            </div>
          </div>
        )}

        {/* ⚠️ 最低出勤日数不足（希望日数を大幅に下回っているスタッフ）警告アラートバナー */}
        {shortageStaffList.length > 0 && (
          <div className="mb-4 bg-amber-50/90 border-2 border-amber-300 rounded-2xl p-4 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-start md:items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-md">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-black bg-amber-600 text-white px-2 py-0.5 rounded-full uppercase tracking-wider">
                    シフト削られ注意・不満防止
                  </span>
                  <span className="text-xs font-bold text-amber-900 bg-white border border-amber-300 px-2 py-0.5 rounded-md flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-amber-600" />
                    対象期間: {format(startDate, 'M/d(E)', { locale: ja })}〜{format(endDate, 'M/d(E)', { locale: ja })}
                  </span>
                  <h3 className="font-black text-amber-950 text-base">
                    希望日数に対して【出勤枠が大幅に不足しているスタッフ】が {shortageStaffList.length}名 います！
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-1.5">
                  {shortageStaffList.map(st => (
                    <button 
                      key={st.userId}
                      onClick={() => setRescueStaffId(st.userId)}
                      className="inline-flex items-center gap-1.5 bg-white hover:bg-amber-100 border border-amber-300 text-amber-950 px-3 py-1 rounded-xl text-xs font-bold shadow-xs transition-all cursor-pointer hover:scale-105"
                      title="クリックしてこのスタッフの救済アシストを開く"
                    >
                      <User className="w-3.5 h-3.5 text-amber-600" />
                      <span>{st.name}</span>
                      <span className="text-[11px] bg-amber-100 text-amber-800 font-black px-1.5 py-0.2 rounded-md border border-amber-200">
                        希望{st.requestedDays}日 ➔ 実働{st.assignedDays}日（{st.requestedDays - st.assignedDays}日不足）
                      </span>
                      <span className="text-[11px] bg-amber-600 text-white font-black px-1.5 py-0.2 rounded-md">
                        救済 ≫
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 self-start md:self-center shrink-0">
              <button 
                onClick={handleRebalanceShifts}
                disabled={isRebalancing}
                className="bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold px-3.5 py-2.5 rounded-xl transition-all shadow-sm hover:shadow cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
              >
                <Scale className={`w-4 h-4 ${isRebalancing ? 'animate-spin' : ''}`} />
                <span>{isRebalancing ? '平準化中...' : '⚡ AIでバランス平準化'}</span>
              </button>
              <button 
                onClick={() => setIsWorkloadPanelOpen(true)}
                className="bg-white hover:bg-amber-50 text-amber-900 border border-amber-300 text-xs font-bold px-3 py-2.5 rounded-xl transition-all shadow-xs cursor-pointer flex items-center gap-1"
              >
                <Users className="w-3.5 h-3.5 text-amber-700" />
                バランス盤
              </button>
            </div>
          </div>
        )}

        {/* 📊 スタッフ別 稼働バランス＆公平性チェッカー盤（開閉式） */}
        <div className="mb-4 bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden transition-all">
          <div 
            onClick={() => setIsWorkloadPanelOpen(!isWorkloadPanelOpen)}
            className="p-3 sm:px-4 flex items-center justify-between cursor-pointer hover:bg-slate-50 transition-colors select-none flex-wrap gap-2"
          >
            <div className="flex items-center gap-3">
              <div className={`p-2 rounded-xl text-white shadow-xs ${
                overworkedStaffList.length > 0 ? 'bg-rose-600' : unassignedStaffList.length > 0 ? 'bg-rose-500' : shortageStaffList.length > 0 ? 'bg-amber-500' : 'bg-indigo-600'
              }`}>
                <Users className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-black text-slate-800 text-sm sm:text-base flex items-center gap-2">
                    <span>📊 スタッフ稼働バランス・公平性チェッカー盤</span>
                  </h3>
                  <span className="text-xs bg-indigo-50 text-indigo-700 font-black px-2.5 py-0.5 rounded-lg border border-indigo-200 flex items-center gap-1 shadow-2xs">
                    <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                    <span>集計期間: {format(startDate, 'yyyy年M月d日(E)', { locale: ja })} 〜 {format(endDate, 'M月d日(E)', { locale: ja })}</span>
                  </span>
                  {overworkedStaffList.length > 0 && (
                    <span className="bg-rose-600 text-white text-xs font-black px-2 py-0.5 rounded-full shadow-xs animate-pulse">
                      🚨 労基法注意(週6〜7日) {overworkedStaffList.length}名
                    </span>
                  )}
                  {unassignedStaffList.length > 0 && (
                    <span className="bg-rose-100 text-rose-700 text-xs font-black px-2 py-0.5 rounded-full border border-rose-200">
                      ⚠️ 未配置 {unassignedStaffList.length}名
                    </span>
                  )}
                  {shortageStaffList.length > 0 && (
                    <span className="bg-amber-100 text-amber-800 text-xs font-black px-2 py-0.5 rounded-full border border-amber-300">
                      ⚠️ 最低日数不足 {shortageStaffList.length}名
                    </span>
                  )}
                  {unassignedStaffList.length === 0 && overworkedStaffList.length === 0 && shortageStaffList.length === 0 && (
                    <span className="bg-emerald-100 text-emerald-700 text-xs font-bold px-2 py-0.5 rounded-full border border-emerald-200 flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                      全員適正配置（希望通り＆週休2日以上確保）
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  誰が何日・何時間入っているかを一覧確認し、週7日全勤（労基法違反）や未配置・シフト不足を即座にチェック・是正できます
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleRebalanceShifts();
                }}
                disabled={isRebalancing}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold text-xs text-white shadow-sm transition-all cursor-pointer disabled:opacity-50 ${
                  overworkedStaffList.length > 0 || unassignedStaffList.length > 0
                    ? 'bg-gradient-to-r from-amber-500 to-rose-600 hover:from-amber-600 hover:to-rose-700 animate-pulse shadow-amber-200'
                    : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
                title="過密スタッフの下書きシフトを未配置・少なめスタッフへ安全に自動バトンタッチして休日を作ります"
              >
                <Scale className={`w-3.5 h-3.5 ${isRebalancing ? 'animate-spin' : ''}`} />
                <span>{isRebalancing ? '平準化中...' : '⚖️ AIで稼働バランスを自動平準化'}</span>
              </button>

              <span className="text-xs font-bold text-indigo-600 hidden md:inline ml-2">
                {isWorkloadPanelOpen ? '閉じる' : '詳細を見る'}
              </span>
              <div className={`p-1.5 rounded-lg bg-slate-100 text-slate-600 transition-transform duration-200 ${isWorkloadPanelOpen ? 'rotate-180' : ''}`}>
                <ChevronDown className="w-4 h-4" />
              </div>
            </div>
          </div>

          {isWorkloadPanelOpen && (
            <div className="border-t border-slate-100 p-4 bg-slate-50/50">
              {/* クイック指標サマリー */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-4">
                <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs">
                  <div className="text-[11px] font-bold text-slate-400">対象スタッフ総数</div>
                  <div className="text-lg font-black text-slate-800 mt-0.5">{users.length}名</div>
                </div>
                <div className="bg-white p-3 rounded-xl border border-emerald-200 shadow-xs">
                  <div className="text-[11px] font-bold text-emerald-600">適正均等（3〜4日）</div>
                  <div className="text-lg font-black text-emerald-700 mt-0.5">
                    {staffStats.filter(s => s.status === 'balanced').length}名
                  </div>
                </div>
                <div className={`p-3 rounded-xl border shadow-xs ${
                  overworkedStaffList.length > 0 ? 'bg-rose-50 border-rose-300' : 'bg-white border-amber-200'
                }`}>
                  <div className={`text-[11px] font-bold ${overworkedStaffList.length > 0 ? 'text-rose-600 font-black' : 'text-amber-600'}`}>
                    過密・休日不足（6〜7日）
                  </div>
                  <div className={`text-lg font-black mt-0.5 ${overworkedStaffList.length > 0 ? 'text-rose-700' : 'text-amber-700'}`}>
                    {overworkedStaffList.length}名
                  </div>
                </div>
                <div className={`p-3 rounded-xl border shadow-xs ${unassignedStaffList.length > 0 ? 'bg-rose-50 border-rose-300' : 'bg-white border-slate-200'}`}>
                  <div className={`text-[11px] font-bold ${unassignedStaffList.length > 0 ? 'text-rose-600 font-black' : 'text-slate-400'}`}>
                    未配置（出勤ゼロ）
                  </div>
                  <div className={`text-lg font-black mt-0.5 ${unassignedStaffList.length > 0 ? 'text-rose-700' : 'text-slate-800'}`}>
                    {unassignedStaffList.length}名
                  </div>
                </div>
                <div className={`p-3 rounded-xl border shadow-xs ${shortageStaffList.length > 0 ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'}`}>
                  <div className={`text-[11px] font-bold ${shortageStaffList.length > 0 ? 'text-amber-700 font-black' : 'text-slate-400'}`}>
                    最低日数不足
                  </div>
                  <div className={`text-lg font-black mt-0.5 ${shortageStaffList.length > 0 ? 'text-amber-800' : 'text-slate-800'}`}>
                    {shortageStaffList.length}名
                  </div>
                </div>
              </div>

              {/* スタッフ一覧テーブル */}
              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100/80 text-slate-600 font-bold border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-4">スタッフ名</th>
                        <th className="py-2.5 px-3">主な役割</th>
                        <th className="py-2.5 px-3 text-center">希望日数</th>
                        <th className="py-2.5 px-3 text-center">{isPeriodDraftMode ? '確定予定' : '確定'}</th>
                        <th className="py-2.5 px-3 text-right">週間労働時間</th>
                        <th className="py-2.5 px-4 text-center">公平性判定</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {staffStats.map(st => (
                        <tr key={st.userId} className={`hover:bg-slate-50 transition-colors ${
                          st.status === 'unassigned' ? 'bg-rose-50/40 font-bold' : 
                          st.status === 'shortage' ? 'bg-amber-50/30' : ''
                        }`}>
                          <td className="py-2.5 px-4 font-bold text-slate-800">
                            {st.status === 'unassigned' || st.status === 'shortage' ? (
                              <button
                                onClick={() => setRescueStaffId(st.userId)}
                                className={`flex items-center gap-2 hover:underline cursor-pointer text-left font-black ${
                                  st.status === 'unassigned' ? 'text-rose-700' : 'text-amber-900'
                                }`}
                                title="クリックして救済アシストを開く"
                              >
                                <User className={`w-3.5 h-3.5 ${st.status === 'unassigned' ? 'text-rose-500' : 'text-amber-600'}`} />
                                <span>{st.name}</span>
                              </button>
                            ) : (
                              <div className="flex items-center gap-2">
                                <User className="w-3.5 h-3.5 text-slate-400" />
                                <span>{st.name}</span>
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600">
                            <span className="bg-slate-100 px-2 py-0.5 rounded text-[11px]">
                              {st.roleName}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-center text-slate-600 font-medium">
                            {st.requestedDays > 0 ? `${st.requestedDays}日` : <span className="text-slate-300">-</span>}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <div className="flex flex-col items-center">
                              <span className={`text-xs font-black px-2 py-0.5 rounded ${
                                st.status === 'critical_overwork'
                                  ? 'bg-rose-600 text-white animate-pulse'
                                  : st.status === 'high_warning'
                                    ? 'bg-amber-600 text-white'
                                    : st.status === 'unassigned' 
                                      ? 'bg-rose-100 text-rose-800 border border-rose-200'
                                      : st.status === 'shortage'
                                        ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                        : st.assignedDays >= 5
                                          ? 'bg-amber-100 text-amber-800'
                                          : st.assignedDays > 0
                                            ? 'bg-indigo-50 text-indigo-700'
                                            : 'text-slate-300'
                              }`}>
                                {st.assignedDays === 0 ? '0日' : isPeriodDraftMode ? `確定予定 ${st.assignedDays}日` : `確定 ${st.assignedDays}日`}
                              </span>
                              {st.omittedDays > 0 && (
                                <span className="text-[9px] text-amber-700 font-bold mt-0.5">
                                  ({st.omittedDays}日省き)
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-700">
                            {st.totalHours > 0 ? `${st.totalHours}h` : <span className="text-slate-300">0.0h</span>}
                          </td>
                          <td className="py-2.5 px-4 text-center">
                            {st.status === 'critical_overwork' && (
                              <span className="inline-flex items-center gap-1 bg-rose-600 text-white px-2.5 py-0.5 rounded-full text-[11px] font-black animate-pulse shadow-xs">
                                🚨 労基法違反(週7日全勤)
                              </span>
                            )}
                            {st.status === 'high_warning' && (
                              <span className="inline-flex items-center gap-1 bg-amber-600 text-white px-2.5 py-0.5 rounded-full text-[11px] font-black shadow-xs">
                                ⚠️ 休日1日のみ(週6日)
                              </span>
                            )}
                            {st.status === 'unassigned' && (
                              <button
                                onClick={() => setRescueStaffId(st.userId)}
                                className="inline-flex items-center gap-1 bg-rose-600 hover:bg-rose-700 text-white px-2.5 py-1 rounded-lg text-[11px] font-black shadow-xs transition cursor-pointer hover:scale-105 whitespace-nowrap shrink-0"
                                title="クリックして救済アシストを開く"
                              >
                                <Sparkles className="w-3 h-3 text-amber-200 shrink-0" />
                                <span>🚨 救済アシスト ≫</span>
                              </button>
                            )}
                            {st.status === 'shortage' && (
                              <button
                                onClick={() => setRescueStaffId(st.userId)}
                                className="inline-flex items-center gap-1 bg-amber-500 hover:bg-amber-600 text-white px-2.5 py-1 rounded-lg text-[11px] font-black shadow-xs transition cursor-pointer hover:scale-105 whitespace-nowrap shrink-0"
                                title="クリックして救済アシスト（追加枠）を開く"
                              >
                                <Sparkles className="w-3 h-3 text-amber-100 shrink-0" />
                                <span>⚠️ 最低日数不足(救済) ≫</span>
                              </button>
                            )}
                            {st.status === 'balanced' && (
                              <span className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full text-[11px] font-bold">
                                🟢 適正均等(週3〜4日)
                              </span>
                            )}
                            {st.status === 'high' && (
                              <span className="inline-flex items-center gap-1 bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full text-[11px] font-bold">
                                🟡 週5日出勤(週休2日)
                              </span>
                            )}
                            {st.status === 'low' && (
                              <span className="inline-flex items-center gap-1 bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full text-[11px] font-bold">
                                🔵 少なめ(週1〜2日)
                              </span>
                            )}
                            {st.status === 'no_request' && (
                              <span className="text-slate-400 text-[11px]">
                                希望なし
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 🎨 コンパクト凡例 ＆ ビュー固有コントロール */}
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 px-1 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-600 font-bold">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded bg-indigo-600 inline-block shadow-2xs" />
              確定済み
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded bg-indigo-100 border-2 border-dashed border-indigo-400 inline-block" />
              確定予定（下書き）
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded border border-dashed border-slate-400 inline-block" style={{ backgroundColor: '#f1f5f9', backgroundImage: 'repeating-linear-gradient(45deg, transparent, transparent 3px, rgba(100,116,139,0.2) 3px, rgba(100,116,139,0.2) 6px)' }} />
              希望（未採用）
            </span>
            <span className="inline-flex items-center gap-1.5 text-rose-600">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" />
              人手不足あり
            </span>
          </div>

          {viewMode === 'matrix' ? (
            <span className="text-[11px] text-slate-500 font-medium">
              💡 空セルをクリックで追加／日付をクリックで時間軸（詳細）へズーム
            </span>
          ) : (
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-bold text-slate-500">時間軸:</span>
              {([
                { key: 'business', label: '7:00〜23:00' },
                { key: 'daytime', label: '9:00〜22:00' },
                { key: 'full', label: '24時間' }
              ] as const).map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setTimelineRange(opt.key)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer whitespace-nowrap shrink-0 ${
                    timelineRange === opt.key
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ============================================================
            📊 ビュー①：一覧マトリクス表（スタッフ × 日付・1画面俯瞰）
           ============================================================ */}
        {viewMode === 'matrix' ? (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            {loading ? (
              <div className="h-64 flex justify-center items-center">
                <div className="animate-spin w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full" />
              </div>
            ) : filteredMatrixUsers.length === 0 ? (
              <div className="p-12 text-center text-slate-500">
                <Users className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <p className="font-bold text-sm">条件に一致するスタッフがいません</p>
                <p className="text-xs text-slate-400 mt-1">店舗・役割フィルタや検索条件をクリアしてご確認ください</p>
              </div>
            ) : (
              <div className="overflow-auto max-h-[74vh]">
                <table className="w-full border-collapse text-xs">
                  <thead className="sticky top-0 z-30 bg-slate-50 shadow-[0_1px_0_0_#e2e8f0]">
                    <tr>
                      <th className="sticky left-0 z-40 bg-slate-100 border-r border-b border-slate-200 px-3 py-2.5 text-left min-w-[175px] w-[175px] font-black text-slate-700">
                        スタッフ ({filteredMatrixUsers.length}名)
                      </th>
                      {dateRange.map(d => {
                        const dStr = format(d, 'yyyy-MM-dd');
                        const dow = d.getDay();
                        const isToday = dStr === format(new Date(), 'yyyy-MM-dd');
                        const summary = daySummaryMap[dStr] || { assignedStaffCount: 0, shiftCount: 0, shortageCount: 0, requestCount: 0 };
                        return (
                          <th
                            key={dStr}
                            onClick={() => {
                              setFocusedTimelineDate(dStr);
                              setViewMode('timeline');
                            }}
                            title={`${format(d, 'M月d日(E)', { locale: ja })} の時間軸詳細を開く（出勤 ${summary.assignedStaffCount}名 / 不足 ${summary.shortageCount}名）`}
                            className={`border-r border-b border-slate-200 px-1.5 py-2 text-center cursor-pointer transition min-w-[92px] hover:bg-indigo-50/80 ${
                              isToday ? 'bg-indigo-50 ring-1 ring-inset ring-indigo-300' :
                              dow === 0 ? 'bg-rose-50/40' :
                              dow === 6 ? 'bg-blue-50/40' : 'bg-slate-50'
                            }`}
                          >
                            <div className={`text-xs font-black flex items-center justify-center gap-1 ${
                              isToday ? 'text-indigo-700' :
                              dow === 0 ? 'text-rose-600' :
                              dow === 6 ? 'text-blue-600' : 'text-slate-700'
                            }`}>
                              <span>{format(d, 'M/d')}</span>
                              <span className="text-[10px] font-bold">({format(d, 'E', { locale: ja })})</span>
                            </div>
                            <div className="mt-1 flex items-center justify-center gap-1">
                              <span className="text-[10px] font-bold text-slate-500">
                                {summary.assignedStaffCount}名
                              </span>
                              {summary.shortageCount > 0 ? (
                                <span className="text-[9px] font-black bg-rose-500 text-white px-1.5 py-0.2 rounded-full">
                                  -{summary.shortageCount}
                                </span>
                              ) : summary.assignedStaffCount > 0 ? (
                                <span className="text-[9px] font-bold bg-emerald-100 text-emerald-700 px-1 py-0.2 rounded-full">
                                  ✓
                                </span>
                              ) : null}
                            </div>
                          </th>
                        );
                      })}
                      <th className="sticky right-0 z-40 bg-slate-100 border-l border-b border-slate-200 px-2.5 py-2 text-center min-w-[96px] w-[96px] font-black text-slate-700">
                        期間合計
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-100">
                    {filteredMatrixUsers.map(u => {
                      const defaultRoleName = userRoleMapState[u.id] || roles[0]?.name || 'ホール';
                      const defaultRoleColor = roleColorMap[defaultRoleName] || '#6366f1';
                      const stStat = staffStats.find(st => st.userId === u.id);
                      const isOverwork = (stStat?.assignedDays || 0) >= 6;
                      const isUnassigned = stStat?.status === 'unassigned';

                      return (
                        <tr key={u.id} className="group hover:bg-slate-50/80 transition-colors">
                          {/* 左固定：スタッフ名 */}
                          <td className="sticky left-0 z-20 bg-white group-hover:bg-slate-50 border-r border-slate-200 px-3 py-2 shadow-[2px_0_6px_-4px_rgba(0,0,0,0.12)]">
                            <div className="flex items-center justify-between gap-1.5">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className="w-1.5 h-8 rounded-full shrink-0"
                                  style={{ backgroundColor: defaultRoleColor }}
                                />
                                <div className="min-w-0">
                                  <div className="font-black text-slate-800 text-xs truncate" title={u.name}>
                                    {u.name}
                                  </div>
                                  <div className="flex items-center gap-1 mt-0.5 text-[10px] text-slate-400 truncate">
                                    <span className="font-bold text-slate-500">{defaultRoleName}</span>
                                    {(u.store_name || u.department) && (
                                      <span className="truncate">・{u.store_name || u.department}</span>
                                    )}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedPreviewStaffId(u.id);
                                  setIsLineSendModalOpen(true);
                                }}
                                className="p-1 rounded-lg text-[#06C755] hover:bg-emerald-50 opacity-70 group-hover:opacity-100 transition cursor-pointer shrink-0"
                                title={`【${u.name}】の確定シフトをLINE確認・送信`}
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>

                          {/* 日別セル */}
                          {dateRange.map(d => {
                            const dStr = format(d, 'yyyy-MM-dd');
                            const dow = d.getDay();
                            const isToday = dStr === format(new Date(), 'yyyy-MM-dd');
                            const cellShifts = shifts.filter(s => {
                              if (s.user_id !== u.id || s.target_date !== dStr) return false;
                              if (!showRequestsOverlay && s.status === 'request') return false;
                              if (selectedRoleFilter !== 'all' && s.role !== selectedRoleFilter) return false;
                              if (selectedDepartment !== 'all') {
                                const shiftStore = s.store_name || s.user?.store_name || s.user?.department;
                                const userStore = u.store_name || u.department;
                                if (enableStoreHelp ? shiftStore !== selectedDepartment : userStore !== selectedDepartment) return false;
                              }
                              return true;
                            });

                            return (
                              <td
                                key={dStr}
                                onClick={() => {
                                  if (cellShifts.length === 0) {
                                    openCellModal(u.id, selectedRoleFilter !== 'all' ? selectedRoleFilter : defaultRoleName, dStr);
                                  }
                                }}
                                className={`border-r border-slate-100 p-1 align-middle text-center transition cursor-pointer ${
                                  isToday ? 'bg-indigo-50/30' :
                                  dow === 0 ? 'bg-rose-50/15' :
                                  dow === 6 ? 'bg-blue-50/15' : ''
                                } hover:bg-indigo-50/50`}
                              >
                                {cellShifts.length === 0 ? (
                                  <div className="h-10 flex items-center justify-center text-slate-300 group/empty hover:text-indigo-500 rounded-lg transition">
                                    <span className="group-hover/empty:hidden text-xs">−</span>
                                    <span className="hidden group-hover/empty:inline text-[10px] font-black bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200">
                                      ＋追加
                                    </span>
                                  </div>
                                ) : (
                                  <div className="space-y-1">
                                    {cellShifts.map(shift => {
                                      const rColor = roleColorMap[shift.role] || defaultRoleColor;
                                      const isRequest = shift.status === 'request';
                                      const isEffectiveDraft = shift.status === 'draft' || (isPeriodDraftMode && shift.status === 'confirmed');
                                      const isHelper = enableStoreHelp && shift.store_name && u.department && shift.store_name !== u.department;
                                      return (
                                        <button
                                          key={shift.id}
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            openEditModal(shift);
                                          }}
                                          className={`w-full text-left rounded-lg px-1.5 py-1 transition hover:brightness-95 cursor-pointer block ${
                                            isRequest
                                              ? 'border border-dashed border-slate-400 text-slate-700'
                                              : isEffectiveDraft
                                                ? 'border-2 border-dashed text-slate-800'
                                                : 'text-white shadow-2xs'
                                          }`}
                                          style={
                                            isRequest
                                              ? {
                                                  backgroundColor: '#f8fafc',
                                                  backgroundImage: 'repeating-linear-gradient(45deg, transparent, transparent 5px, rgba(148,163,184,0.16) 5px, rgba(148,163,184,0.16) 10px)'
                                                }
                                              : isEffectiveDraft
                                                ? {
                                                    backgroundColor: `${rColor}1A`,
                                                    borderColor: rColor
                                                  }
                                                : {
                                                    backgroundColor: rColor
                                                  }
                                          }
                                          title={`${u.name} / ${shift.role}\n${shift.start_time.substring(0,5)} 〜 ${shift.end_time.substring(0,5)}\n状態: ${isRequest ? '希望（未採用）' : isEffectiveDraft ? '確定予定（下書き）' : '確定済み'}`}
                                        >
                                          <div className="font-black text-[11px] leading-tight whitespace-nowrap text-center">
                                            {shift.start_time.substring(0,5)}–{shift.end_time.substring(0,5)}
                                          </div>
                                          <div className={`text-[9px] leading-tight mt-0.5 flex items-center justify-center gap-0.5 truncate ${
                                            isRequest || isEffectiveDraft ? 'text-slate-600 font-bold' : 'text-white/90 font-bold'
                                          }`}>
                                            {isRequest && <span className="text-rose-600 font-black">希望</span>}
                                            {isEffectiveDraft && <span>予定</span>}
                                            {isHelper && <span className="bg-amber-300 text-slate-900 px-1 rounded">応援</span>}
                                            <span className="truncate">{shift.role}</span>
                                          </div>
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </td>
                            );
                          })}

                          {/* 右固定：期間合計 */}
                          <td className="sticky right-0 z-20 bg-white group-hover:bg-slate-50 border-l border-slate-200 px-2 py-2 text-center shadow-[-2px_0_6px_-4px_rgba(0,0,0,0.12)]">
                            <div className={`font-black text-xs whitespace-nowrap ${
                              isOverwork ? 'text-rose-600' :
                              isUnassigned ? 'text-rose-600' :
                              (stStat?.assignedDays || 0) > 0 ? 'text-slate-800' : 'text-slate-300'
                            }`}>
                              {stStat?.assignedDays || 0}日
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 whitespace-nowrap">
                              {stStat?.totalHours || 0}h
                            </div>
                            {isUnassigned && (
                              <button
                                type="button"
                                onClick={() => setRescueStaffId(u.id)}
                                className="mt-0.5 text-[9px] font-black bg-rose-100 hover:bg-rose-200 text-rose-700 px-1.5 py-0.2 rounded cursor-pointer whitespace-nowrap"
                              >
                                救済
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>

                  {/* 下部固定：日別の出勤人数・過不足サマリー行 */}
                  <tfoot className="sticky bottom-0 z-30 bg-slate-100 border-t-2 border-slate-300">
                    <tr>
                      <td className="sticky left-0 z-40 bg-slate-200/90 border-r border-slate-300 px-3 py-2 font-black text-slate-700 text-xs">
                        日別合計・過不足
                      </td>
                      {dateRange.map(d => {
                        const dStr = format(d, 'yyyy-MM-dd');
                        const summary = daySummaryMap[dStr] || { assignedStaffCount: 0, shiftCount: 0, shortageCount: 0, requestCount: 0 };
                        return (
                          <td
                            key={dStr}
                            onClick={() => {
                              setFocusedTimelineDate(dStr);
                              setViewMode('timeline');
                            }}
                            className={`border-r border-slate-200 px-1 py-1.5 text-center cursor-pointer transition hover:bg-indigo-100/60 ${
                              summary.shortageCount > 0 ? 'bg-rose-50' : ''
                            }`}
                          >
                            <div className="font-black text-slate-800 text-[11px]">{summary.assignedStaffCount}名</div>
                            {summary.shortageCount > 0 ? (
                              <div className="text-[10px] font-black text-rose-600">不足 {summary.shortageCount}</div>
                            ) : (
                              <div className="text-[10px] font-bold text-emerald-600">充足</div>
                            )}
                          </td>
                        );
                      })}
                      <td className="sticky right-0 z-40 bg-slate-200/90 border-l border-slate-300 px-2 py-2 text-center font-black text-indigo-700 text-xs">
                        計{shifts.filter(s => s.status !== 'request').length}枠
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        ) : (
          /* ============================================================
              ⏱️ ビュー②：時間軸タイムライン（営業時間フォーカス＆日付クイックジャンプ）
             ============================================================ */
          <div className="space-y-3">
            {/* 📅 日付クイックジャンプバー（1日集中表示 / 全日表示 切替） */}
            {dateRange.length > 1 && (
              <div className="bg-white border border-slate-200 rounded-2xl p-2 flex items-center gap-1.5 overflow-x-auto shadow-2xs">
                <button
                  type="button"
                  onClick={() => setFocusedTimelineDate(null)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer whitespace-nowrap shrink-0 ${
                    focusedTimelineDate === null
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                  }`}
                >
                  全{dateRange.length}日を表示
                </button>
                {dateRange.map(d => {
                  const dStr = format(d, 'yyyy-MM-dd');
                  const dow = d.getDay();
                  const isSel = focusedTimelineDate === dStr;
                  const summary = daySummaryMap[dStr];
                  return (
                    <button
                      key={dStr}
                      type="button"
                      onClick={() => setFocusedTimelineDate(isSel ? null : dStr)}
                      className={`px-2.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1 whitespace-nowrap shrink-0 border ${
                        isSel
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                          : dow === 0
                            ? 'bg-rose-50/50 text-rose-700 border-rose-200 hover:bg-rose-100/70'
                            : dow === 6
                              ? 'bg-blue-50/50 text-blue-700 border-blue-200 hover:bg-blue-100/70'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span>{format(d, 'M/d(E)', { locale: ja })}</span>
                      {summary && summary.shortageCount > 0 && (
                        <span className={`w-2 h-2 rounded-full ${isSel ? 'bg-amber-300' : 'bg-rose-500'}`} title={`不足 ${summary.shortageCount}名`} />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="bg-slate-50 rounded-2xl overflow-y-auto relative max-h-[72vh] p-1 sm:p-2">
              {loading ? (
                <div className="h-64 flex justify-center items-center"><div className="animate-spin w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full"></div></div>
              ) : (
                <div className="flex flex-col space-y-5">
                  {dateRange
                    .filter(d => !focusedTimelineDate || format(d, 'yyyy-MM-dd') === focusedTimelineDate)
                    .map(d => {
                    const dStr = format(d, 'yyyy-MM-dd');
                    const dayShifts = shifts.filter(s => s.target_date === dStr && (showRequestsOverlay || s.status !== 'request'));
                    const isToday = dStr === format(new Date(), 'yyyy-MM-dd');
                    const summary = daySummaryMap[dStr];
                    const visibleRoles = selectedRoleFilter === 'all' ? roles : roles.filter(r => r.name === selectedRoleFilter);

                    return (
                      <div key={dStr} className={`bg-white border ${isToday ? 'border-indigo-300 shadow-md' : 'border-slate-200 shadow-xs'} rounded-2xl overflow-hidden`}>
                        <div className={`px-4 py-2.5 font-bold flex items-center justify-between border-b border-slate-200 ${isToday ? 'bg-indigo-50 text-indigo-800' : 'bg-slate-50 text-slate-800'}`}>
                          <div className="flex items-center gap-2">
                            <span className="text-base font-black">
                              {format(d, 'M月d日')} ({format(d, 'E', { locale: ja })})
                            </span>
                            {isToday && <span className="text-[11px] bg-indigo-600 text-white px-2 py-0.5 rounded-full font-bold">本日</span>}
                            {summary && (
                              <span className="text-xs font-bold text-slate-500 ml-1">
                                出勤 {summary.assignedStaffCount}名
                              </span>
                            )}
                            {summary && summary.shortageCount > 0 && (
                              <span className="text-[11px] bg-rose-100 text-rose-700 border border-rose-200 px-2 py-0.5 rounded-full font-black">
                                ⚠️ 不足 {summary.shortageCount}名
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setViewMode('matrix');
                              setFocusedTimelineDate(null);
                            }}
                            className="text-xs font-bold text-indigo-600 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                          >
                            📊 一覧表へ戻る
                          </button>
                        </div>

                        <div className="overflow-x-auto">
                          <div className="min-w-[820px]">
                            <div className="flex border-b border-slate-200 bg-slate-50">
                              <div className="w-48 shrink-0 p-2 font-bold text-slate-500 border-r border-slate-200 text-xs flex items-center justify-center bg-slate-100 sticky left-0 z-20">
                                スタッフ / 役割
                              </div>
                              <div className="flex-1 flex">
                                {timelineWindow.hours.map(h => (
                                  <div key={h} className="flex-1 border-r border-slate-200 text-center py-1.5 bg-slate-50">
                                    <span className="text-[11px] font-bold text-slate-500">{h}:00</span>
                                  </div>
                                ))}
                              </div>
                            </div>

                            <div className="divide-y divide-slate-100">
                              {visibleRoles.map(role => {
                                const roleShifts = dayShifts.filter(s => {
                                  if (s.role !== role.name) return false;
                                  if (selectedDepartment !== 'all') {
                                    const shiftStore = s.store_name || s.user?.store_name || s.user?.department;
                                    if (enableStoreHelp) {
                                      return shiftStore === selectedDepartment;
                                    } else {
                                      const userStore = s.user?.store_name || s.user?.department;
                                      return userStore === selectedDepartment;
                                    }
                                  }
                                  return true;
                                });

                                const deptStaffsWithRole = selectedDepartment !== 'all' 
                                  ? filteredMatrixUsers.filter(u => {
                                      const userStore = u.store_name || u.department;
                                      return userStore === selectedDepartment && (userRoleMapState[u.id] || roles[0]?.name) === role.name;
                                    }).map(u => u.id)
                                  : [];
                                const allowedIds = new Set(filteredMatrixUsers.map(u => u.id));
                                const staffIds = [...new Set([...roleShifts.map(s => s.user_id), ...deptStaffsWithRole])].filter(id => allowedIds.has(id) || !staffSearchQuery.trim());

                                return (
                                  <React.Fragment key={role.name}>
                                    {/* 🌟 役割ごとの必要枠＆過不足インテリジェントゲージ（営業時間フォーカス連動） */}
                                    {(() => {
                                      const dow = d.getDay();
                                      const dayReqs = requirements.filter(r => r.day_of_week === dow && r.role === role.name);
                                      const dayAssignedShifts = roleShifts.filter(s => s.status !== 'request');

                                      let totalShortageCount = 0;

                                      const hourData = timelineWindow.hours.map(h => {
                                        let reqCount = 0;
                                        dayReqs.forEach(req => {
                                          const [sh] = req.start_time.split(':').map(Number);
                                          const [eh, em] = req.end_time.split(':').map(Number);
                                          const endHour = em > 0 ? eh : eh - 1;
                                          if (h >= sh && h <= endHour) reqCount += req.required_count || 0;
                                        });

                                        let actCount = 0;
                                        dayAssignedShifts.forEach(shift => {
                                          const [sh] = shift.start_time.split(':').map(Number);
                                          const [eh, em] = shift.end_time.split(':').map(Number);
                                          const endHour = em > 0 ? eh : eh - 1;
                                          if (h >= sh && h <= endHour) actCount++;
                                        });

                                        const diff = reqCount - actCount;
                                        if (diff > 0) totalShortageCount += diff;

                                        return { h, reqCount, actCount, diff };
                                      });

                                      return (
                                        <div className="flex bg-slate-50/80 border-b border-slate-200">
                                          <div className="w-48 shrink-0 px-3 py-2 font-bold text-slate-700 border-r border-slate-200 flex items-center justify-between gap-1 sticky left-0 z-10 bg-slate-100">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: role.color }} />
                                              <span className="text-xs font-black text-slate-800 truncate">{role.name}</span>
                                            </div>
                                            {totalShortageCount > 0 ? (
                                              <span className="text-[10px] bg-rose-600 text-white font-black px-1.5 py-0.5 rounded shrink-0">
                                                -{totalShortageCount}不足
                                              </span>
                                            ) : dayReqs.length === 0 ? (
                                              <button
                                                onClick={() => navigate('/shift/admin/patterns')}
                                                className="text-[10px] bg-amber-100 hover:bg-amber-200 text-amber-800 font-bold px-1.5 py-0.5 rounded shrink-0 cursor-pointer"
                                                title="必要人数枠の設定画面を開く"
                                              >
                                                枠未設定
                                              </button>
                                            ) : (
                                              <span className="text-[10px] bg-emerald-100 text-emerald-700 font-bold px-1.5 py-0.5 rounded shrink-0">
                                                ✓ 充足
                                              </span>
                                            )}
                                          </div>

                                          <div className="flex-1 flex relative min-h-[38px]">
                                            {hourData.map(({ h, reqCount, actCount, diff }) => {
                                              const isShortage = diff > 0;
                                              const isFull = reqCount > 0 && diff === 0;
                                              const isSurplus = reqCount > 0 && diff < 0;

                                              return (
                                                <div
                                                  key={h}
                                                  onClick={() => {
                                                    if (isShortage) {
                                                      const shStr = h.toString().padStart(2, '0') + ':00';
                                                      const ehStr = (h + 1).toString().padStart(2, '0') + ':00';
                                                      setModalData({
                                                        target_date: dStr,
                                                        role: role.name,
                                                        start_time: shStr,
                                                        end_time: ehStr,
                                                        user_id: users[0]?.id
                                                      });
                                                      setIsModalOpen(true);
                                                    }
                                                  }}
                                                  className={`flex-1 border-r border-slate-200 flex flex-col justify-center items-center py-0.5 text-center transition ${
                                                    isShortage
                                                      ? 'bg-rose-500 hover:bg-rose-600 text-white cursor-pointer'
                                                      : isFull
                                                        ? 'bg-emerald-50 text-emerald-800'
                                                        : isSurplus
                                                          ? 'bg-blue-50 text-blue-800'
                                                          : 'text-slate-300'
                                                  }`}
                                                  title={`${h}:00〜${h+1}:00 / 必要: ${reqCount}名 / 配置: ${actCount}名${isShortage ? `（クリックで追加）` : ''}`}
                                                >
                                                  <div className="text-[10px] font-black leading-tight">
                                                    {isShortage ? `-${diff}` : reqCount > 0 ? `${actCount}/${reqCount}` : actCount > 0 ? `${actCount}` : '·'}
                                                  </div>
                                                </div>
                                              );
                                            })}
                                          </div>
                                        </div>
                                      );
                                    })()}

                                    {staffIds.length === 0 ? (
                                      <div className="flex text-xs">
                                        <div className="w-48 shrink-0 px-3 py-2 text-slate-400 border-r border-slate-100 sticky left-0 z-10 bg-white">
                                          配置なし
                                        </div>
                                        <div className="flex-1 flex relative bg-slate-50/20">
                                          {timelineWindow.hours.map(h => (
                                            <div key={h} className="flex-1 border-r border-slate-100/60 h-full" />
                                          ))}
                                        </div>
                                      </div>
                                    ) : (
                                      staffIds.map(uid => {
                                        const userObj = users.find(u => u.id === uid);
                                        const userShifts = roleShifts.filter(s => s.user_id === uid);
                                        const userStats = staffStats.find(st => st.userId === uid);
                                        const isHelperStaff = enableStoreHelp && selectedDepartment !== 'all' && userObj?.department && userObj.department !== selectedDepartment;
                                        const isTodayWorking = userShifts.some(s => s.status !== 'request');

                                        return (
                                          <div key={uid} className="flex group hover:bg-slate-50 transition-colors">
                                            {/* スリム化した左固定スタッフ列（2段構成・視認性重視） */}
                                            <div
                                              className="w-48 shrink-0 px-3 py-2 border-r border-slate-100 flex items-center justify-between gap-1.5 sticky left-0 z-10 bg-white group-hover:bg-slate-50 transition-colors shadow-[1px_0_5px_-2px_rgba(0,0,0,0.08)]"
                                              title={userStats ? `期間計: ${userStats.assignedDays}日 (${userStats.totalHours}h) / 希望: ${userStats.requestedDays}日` : undefined}
                                            >
                                              <div className="min-w-0">
                                                <div className="flex items-center gap-1.5">
                                                  <span className={`w-2 h-2 rounded-full shrink-0 ${isTodayWorking ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                                                  <span className="truncate text-xs font-black text-slate-800">
                                                    {userObj?.name || (userShifts[0]?.user?.name && userShifts[0]?.user?.name !== '不明' ? userShifts[0]?.user?.name : '') || '不明なユーザー'}
                                                  </span>
                                                  {isHelperStaff && (
                                                    <span className="text-[9px] bg-amber-100 text-amber-800 font-black px-1 rounded shrink-0">応援</span>
                                                  )}
                                                </div>
                                                <div className="flex items-center gap-1.5 mt-0.5 ml-3.5 text-[10px] text-slate-400">
                                                  <span className="truncate">{userObj?.store_name || userObj?.department || '自店'}</span>
                                                  {userStats && (
                                                    <span className={`font-bold shrink-0 ${
                                                      userStats.assignedDays >= 6 ? 'text-rose-600' : 'text-indigo-600'
                                                    }`}>
                                                      計{userStats.assignedDays}日/{userStats.totalHours}h
                                                    </span>
                                                  )}
                                                </div>
                                              </div>
                                              <button
                                                type="button"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  setSelectedPreviewStaffId(uid);
                                                  setIsLineSendModalOpen(true);
                                                }}
                                                className="shrink-0 p-1 rounded-md text-[#06C755] hover:bg-emerald-50 transition cursor-pointer"
                                                title={`【${userObj?.name || 'スタッフ'}】の確定シフトをLINE送信・プレビュー`}
                                              >
                                                <MessageSquare className="w-3.5 h-3.5" />
                                              </button>
                                            </div>

                                            {/* 営業時間フォーカス時間軸セル */}
                                            <div 
                                              className="flex-1 relative min-h-[44px] group/cell bg-white flex cursor-pointer"
                                              onClick={(e) => {
                                                if ((e.target as HTMLElement).closest('.shift-block')) return;
                                                openCellModal(uid, role.name, dStr);
                                              }}
                                            >
                                              <div className="absolute inset-0 flex pointer-events-none">
                                                {timelineWindow.hours.map(h => (
                                                  <div key={h} className="flex-1 border-r border-slate-100/70 h-full" />
                                                ))}
                                              </div>

                                              <div className="absolute inset-0">
                                                {userShifts.map(shift => {
                                                  const [sh, sm] = shift.start_time.split(':').map(Number);
                                                  const [eh, em] = shift.end_time.split(':').map(Number);
                                                  const startMinutes = Math.max(0, (sh * 60 + sm) - timelineWindow.startHour * 60);
                                                  const endMinutes = Math.min(timelineWindow.totalMinutes, (eh * 60 + em) - timelineWindow.startHour * 60);
                                                  const leftPercent = (startMinutes / timelineWindow.totalMinutes) * 100;
                                                  const widthPercent = Math.max(2, ((endMinutes - startMinutes) / timelineWindow.totalMinutes) * 100);
                                                  const isRequest = shift.status === 'request';
                                                  const isEffectiveDraft = shift.status === 'draft' || (isPeriodDraftMode && shift.status === 'confirmed');
                                                  const isShiftHelper = enableStoreHelp && shift.store_name && userObj?.department && shift.store_name !== userObj.department;

                                                  return (
                                                    <div
                                                      key={shift.id}
                                                      onClick={(e) => { e.stopPropagation(); openEditModal(shift); }}
                                                      className="shift-block absolute top-1.5 bottom-1.5 rounded-lg shadow-xs flex items-center justify-center text-white text-xs font-black hover:brightness-110 hover:-translate-y-0.5 transition-all z-10 px-2 overflow-hidden whitespace-nowrap cursor-pointer"
                                                      style={{
                                                        backgroundColor: role.color,
                                                        backgroundImage: isRequest 
                                                          ? 'repeating-linear-gradient(45deg, transparent, transparent 8px, rgba(255,255,255,0.35) 8px, rgba(255,255,255,0.35) 16px)'
                                                          : undefined,
                                                        opacity: isRequest ? 0.72 : isEffectiveDraft ? 0.88 : 1,
                                                        border: isRequest ? '2px dashed #fff' : isEffectiveDraft ? '2px dotted #fff' : '1px solid rgba(0,0,0,0.12)',
                                                        left: `${leftPercent}%`,
                                                        width: `${widthPercent}%`
                                                      }}
                                                      title={`${isShiftHelper ? `【🤝 ${userObj?.department}より応援勤務】` : ''}勤務店舗: ${shift.store_name || userObj?.department || '自店'} (${isRequest ? "従業員の希望（未採用）" : isEffectiveDraft ? "確定予定（下書き）" : "確定済み"})`}
                                                    >
                                                      <div className="flex items-center gap-1 truncate pointer-events-none">
                                                        {isShiftHelper && (
                                                          <span className="bg-amber-300 text-slate-900 text-[9px] font-black px-1 rounded shrink-0">
                                                            応援
                                                          </span>
                                                        )}
                                                        <span>{shift.start_time.substring(0,5)}–{shift.end_time.substring(0,5)}</span>
                                                        {isRequest && <span className="text-[10px] opacity-90">(希望)</span>}
                                                        {isEffectiveDraft && <span className="text-[10px] opacity-90">(予定)</span>}
                                                      </div>
                                                    </div>
                                                  );
                                                })}
                                              </div>
                                            </div>
                                          </div>
                                        );
                                      })
                                    )}
                                  </React.Fragment>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center animate-fade-in">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden border border-slate-200">
            <div className="bg-indigo-600 p-4 flex justify-between items-center">
              <div className="flex items-center gap-2">
                <h2 className="text-white font-bold text-lg">{modalData.id ? 'シフト編集' : 'シフト直接追加'}</h2>
                {modalData.id && (
                  <span className={`text-[10px] font-black px-2 py-0.5 rounded-md shadow-2xs ${
                    modalData.status === 'confirmed' ? 'bg-emerald-500 text-white' :
                    modalData.status === 'request' ? 'bg-rose-500 text-white' :
                    'bg-amber-400 text-slate-900'
                  }`}>
                    {modalData.status === 'confirmed' ? '確定済み' : modalData.status === 'request' ? '従業員希望' : '下書き（ドラフト）'}
                  </span>
                )}
              </div>
              <button onClick={() => setIsModalOpen(false)} className="text-white/70 hover:text-white transition">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">対象日</label>
                <input type="date" value={modalData.target_date || ''} onChange={e => setModalData({...modalData, target_date: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium" />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">役割</label>
                <select value={modalData.role || ''} onChange={e => setModalData({...modalData, role: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium">
                  {roles.map(r => <option key={r.name} value={r.name}>{r.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">開始時間</label>
                  <input type="time" value={modalData.start_time || ''} onChange={e => setModalData({...modalData, start_time: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">終了時間</label>
                  <input type="time" value={modalData.end_time || ''} onChange={e => setModalData({...modalData, end_time: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium" />
                </div>
              </div>
              {/* 勤務先店舗（店舗間応援機能ONの場合に表示） */}
              {enableStoreHelp && (
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1 flex items-center justify-between">
                    <span className="flex items-center gap-1">
                      <Building2 className="w-3.5 h-3.5 text-indigo-600" />
                      勤務先店舗（応援先）
                    </span>
                    <span className="text-[10px] text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full font-bold">
                      🤝 応援機能有効
                    </span>
                  </label>
                  <select
                    value={modalData.store_name || (selectedDepartment !== 'all' ? selectedDepartment : (departmentsList[0] || ''))}
                    onChange={e => setModalData({...modalData, store_name: e.target.value})}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 font-bold text-slate-800"
                  >
                    {departmentsList.map(d => (
                      <option key={d} value={d}>🏪 {d}</option>
                    ))}
                    {departmentsList.length === 0 && <option value="">🏪 店舗指定なし（全社共通）</option>}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">担当者</label>
                <select 
                  value={modalData.user_id || ''} 
                  onChange={e => {
                    const newUserId = e.target.value;
                    const selUser = users.find(u => u.id === newUserId);
                    const userStore = selUser?.store_name || selUser?.department;
                    setModalData({
                      ...modalData, 
                      user_id: newUserId,
                      store_name: modalData.store_name || (selectedDepartment !== 'all' ? selectedDepartment : (userStore || departmentsList[0] || ''))
                    });
                  }} 
                  className="w-full bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-lg p-2 font-bold"
                >
                  <option value="">選択してください</option>
                  {users
                    .filter(u => {
                      if (!enableStoreHelp && selectedDepartment !== 'all') {
                        const uStore = u.store_name || u.department;
                        return uStore === selectedDepartment;
                      }
                      return true;
                    })
                    .map(u => {
                      const uStore = u.store_name || u.department;
                      return (
                        <option key={u.id} value={u.id}>
                          {u.name} {uStore ? `(${uStore})` : ''}
                        </option>
                      );
                    })}
                </select>

                {/* 応援勤務に関するガイダンス表示 */}
                {(() => {
                  const assignedUser = users.find(u => u.id === modalData.user_id);
                  const userHomeStore = assignedUser?.store_name || assignedUser?.department;
                  const targetStore = modalData.store_name || (selectedDepartment !== 'all' ? selectedDepartment : userHomeStore);
                  const isHelper = enableStoreHelp && userHomeStore && targetStore && userHomeStore !== targetStore;
                  if (isHelper) {
                    return (
                      <div className="mt-2 p-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-center gap-1.5 font-bold">
                        <span>🤝</span>
                        <span>【他店応援】{assignedUser.name} 様（{userHomeStore}所属）を【{targetStore}】へ応援勤務として配置します。</span>
                      </div>
                    );
                  }
                  return null;
                })()}
              </div>
              
              <div className="flex flex-wrap gap-2 mt-6">
                {modalData.id && (
                  <button 
                    type="button"
                    onClick={() => handleDeleteShift(modalData.id!, modalData.status)} 
                    className="px-3 py-3 bg-red-50 text-red-600 rounded-xl font-bold hover:bg-red-100 transition flex items-center justify-center whitespace-nowrap text-xs cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4 mr-1.5" />
                    {modalData.status === 'request' ? '却下する' : '削除する'}
                  </button>
                )}

                {modalData.id && modalData.status === 'confirmed' && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!modalData.id) return;
                      try {
                        const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
                        let q = supabase.from('advanced_shifts').update({ status: 'draft' }).eq('id', modalData.id);
                        if (tenantIdData) q = q.eq('tenant_id', tenantIdData);
                        const { error } = await q;
                        if (error) throw error;
                        setIsModalOpen(false);
                        fetchSettingsAndData();
                        alert('このシフトの確定を解除し、下書きに戻しました');
                      } catch (e: any) {
                        alert('確定解除に失敗しました: ' + e.message);
                      }
                    }}
                    className="px-3 py-3 bg-amber-50 text-amber-900 border border-amber-300 rounded-xl font-bold hover:bg-amber-100 transition flex items-center justify-center whitespace-nowrap text-xs cursor-pointer"
                    title="このシフトのみ確定を解除して下書き状態に戻します"
                  >
                    <RotateCcw className="w-4 h-4 mr-1.5 text-amber-700" />
                    確定解除（下書きへ）
                  </button>
                )}

                <button 
                  type="button"
                  onClick={handleSaveShift} 
                  disabled={saving} 
                  className="flex-1 bg-indigo-600 text-white font-bold py-3 rounded-xl shadow-md hover:bg-indigo-700 transition flex items-center justify-center text-xs cursor-pointer"
                >
                  {saving ? <div className="animate-spin w-4 h-4 border-2 border-white/30 border-t-white rounded-full"></div> : <><Save className="w-4 h-4 mr-1.5" />{modalData.status === 'request' ? 'この希望で確定する' : '確定する'}</>}
                </button>
              </div>

              {/* 🚨 店長の神機能：急な欠員時の緊急代打ヘルプ募集ボタン */}
              {modalData.id && (
                <div className="mt-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      setEmergencyHelpTarget({
                        shiftId: modalData.id!,
                        userId: modalData.user_id || '',
                        targetDate: modalData.target_date || '',
                        startTime: modalData.start_time?.substring(0, 5) || '10:00',
                        endTime: modalData.end_time?.substring(0, 5) || '18:00',
                        role: modalData.role || 'ホール',
                        storeName: modalData.store_name || selectedDepartment
                      });
                      setIsEmergencyModalOpen(true);
                    }}
                    className="w-full py-2.5 px-3 bg-gradient-to-r from-rose-500 to-amber-500 hover:from-rose-600 hover:to-amber-600 text-white rounded-xl font-bold text-xs shadow-sm transition flex items-center justify-center gap-2 cursor-pointer"
                    title="急な欠員が発生した際、この日時に出勤予定のない空きスタッフ全員へLINEで緊急代打ヘルプを一斉募集します"
                  >
                    <AlertTriangle className="w-4 h-4 text-white animate-pulse" />
                    <span>🚨 この枠の代打ヘルプをLINEで一斉募集</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 🚨 策B：未配置スタッフ専用 クイック救済アシストモーダル */}
      {rescueStaffId && rescueStaffUser && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl overflow-hidden border border-slate-200 max-h-[90vh] flex flex-col">
            {/* モーダルヘッダー */}
            <div className="bg-gradient-to-r from-rose-600 via-rose-500 to-amber-500 p-5 text-white flex justify-between items-start shrink-0">
              <div>
                <div className="inline-flex items-center gap-1.5 bg-white/20 backdrop-blur-md px-2.5 py-0.5 rounded-full text-xs font-black tracking-wider uppercase mb-1">
                  <Sparkles className="w-3.5 h-3.5 text-amber-200" />
                  未配置スタッフ クイック救済アシスト（策B）
                </div>
                <h2 className="text-xl font-black flex items-center gap-2">
                  <span>{rescueStaffUser.name} 様</span>
                  <span className="text-xs bg-white/25 px-2.5 py-0.5 rounded-lg font-bold border border-white/30">
                    専門職種: {rescueStaffRole}
                  </span>
                </h2>
                <p className="text-xs text-rose-100 mt-1">
                  専門職種【{rescueStaffRole}】を守ったまま、本人の希望日に合わせて「空き枠への追加」または「同職種スタッフとの交代」を1クリックで実行できます。
                </p>
              </div>
              <button 
                onClick={() => setRescueStaffId(null)} 
                className="text-white/80 hover:text-white hover:bg-white/10 p-1.5 rounded-full transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* モーダルコンテンツ（スクロール可能） */}
            <div className="p-6 overflow-y-auto space-y-4 bg-slate-50/50 flex-1">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-slate-800 text-sm flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-indigo-600" />
                  本人の出勤希望日（全 {rescueOptions.length} 日）
                </h3>
                <span className="text-xs text-slate-500">
                  ※本人が出勤可能と回答した希望日のみを表示しています
                </span>
              </div>

              {rescueOptions.length === 0 ? (
                <div className="bg-white p-8 rounded-2xl border border-slate-200 text-center text-slate-500">
                  <p className="font-bold">この期間に提出された出勤希望シフトがありません</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {rescueOptions.map((opt) => (
                    <div 
                      key={opt.requestId}
                      className={`p-4 rounded-2xl border transition-all ${
                        opt.isAlreadyAssigned
                          ? 'bg-emerald-50/60 border-emerald-200'
                          : 'bg-white border-slate-200 shadow-xs hover:border-slate-300'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3 mb-3">
                        <div className="flex items-center gap-2.5">
                          <span className="text-base font-black text-slate-800">
                            {format(new Date(opt.targetDate), 'M月d日(E)', { locale: ja })}
                          </span>
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md">
                            <Clock className="w-3 h-3 text-slate-400" />
                            希望時間: {opt.startTime} 〜 {opt.endTime}（{opt.durationHours}h）
                          </span>
                        </div>

                        {opt.isAlreadyAssigned && (
                          <span className="inline-flex items-center gap-1 text-xs font-black text-emerald-700 bg-emerald-100 px-2.5 py-1 rounded-lg">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            この日に配置済み
                          </span>
                        )}
                      </div>

                      {/* アクション選択肢 */}
                      {!opt.isAlreadyAssigned && (
                        <div className="space-y-2.5">
                          {/* 選択肢1：空き枠に追加配置 */}
                          <div className="flex items-center justify-between bg-emerald-50/70 p-3 rounded-xl border border-emerald-200/80 gap-3">
                            <div>
                              <div className="text-xs font-black text-emerald-900 flex items-center gap-1">
                                <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                                空き枠に追加配置（下書き）
                              </div>
                              <div className="text-[11px] text-emerald-700 mt-0.5">
                                現在の同職種配置: {opt.sameRoleAssignedCount}名。本人の希望時間（{opt.startTime}〜{opt.endTime}）で枠を追加して配置します。
                              </div>
                            </div>
                            <button
                              disabled={isRescuing}
                              onClick={() => handleExecuteRescue(opt.targetDate, opt.startTime, opt.endTime, opt.role)}
                              className="shrink-0 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs px-3.5 py-2 rounded-xl shadow-xs transition cursor-pointer disabled:opacity-50 flex items-center gap-1"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>追加配置する</span>
                            </button>
                          </div>

                          {/* 選択肢2：同職種スタッフとの交代（バトンタッチ） */}
                          {opt.donorCandidates.length > 0 && (
                            <div className="bg-amber-50/70 p-3 rounded-xl border border-amber-200/80 space-y-2">
                              <div className="text-xs font-black text-amber-900 flex items-center gap-1">
                                <ArrowRightLeft className="w-3.5 h-3.5 text-amber-600" />
                                同職種スタッフと交代して配置（過密緩和）
                              </div>
                              <div className="text-[11px] text-amber-700">
                                すでに配置されている同職種スタッフから交代します（相手の出勤日は1日減り、休日になります）。
                              </div>

                              <div className="space-y-1.5 pt-1">
                                {opt.donorCandidates.map(donor => (
                                  <div 
                                    key={donor.shiftId}
                                    className="flex items-center justify-between bg-white p-2.5 rounded-lg border border-amber-200 shadow-2xs gap-2"
                                  >
                                    <div className="flex items-center gap-2">
                                      <User className="w-3.5 h-3.5 text-amber-600" />
                                      <span className="font-black text-xs text-slate-800">{donor.userName} 様</span>
                                      <span className="text-[11px] text-slate-500 font-medium">（{donor.startTime}〜{donor.endTime}）</span>
                                      <span className={`text-[10px] font-black px-2 py-0.5 rounded shadow-2xs ${
                                        donor.assignedDays >= 7 
                                          ? 'bg-rose-600 text-white animate-pulse' 
                                          : donor.assignedDays === 6
                                            ? 'bg-amber-600 text-white'
                                            : donor.assignedDays === 5
                                              ? 'bg-amber-500 text-white' 
                                              : 'bg-slate-100 text-slate-700'
                                      }`}>
                                        {donor.assignedDays >= 7 ? '🚨 週7日全勤(休日なし)' : donor.assignedDays === 6 ? '⚠️ 週6日出勤(休日不足)' : `週間${donor.assignedDays}日出勤`} / {donor.totalHours}h
                                      </span>
                                    </div>
                                    <button
                                      disabled={isRescuing}
                                      onClick={() => handleExecuteRescue(opt.targetDate, donor.startTime, donor.endTime, opt.role, donor.shiftId, donor.userName)}
                                      className={`shrink-0 font-black text-[11px] px-3 py-1.5 rounded-lg shadow-2xs transition cursor-pointer disabled:opacity-50 flex items-center gap-1 text-white ${
                                        donor.assignedDays >= 7 
                                          ? 'bg-rose-600 hover:bg-rose-700' 
                                          : donor.assignedDays === 6
                                            ? 'bg-amber-600 hover:bg-amber-700'
                                            : 'bg-amber-500 hover:bg-amber-600'
                                      }`}
                                      title={donor.assignedDays >= 7 ? 'この人と交代して、このスタッフに休日を作ります（労基法遵守）' : 'この人と交代します'}
                                    >
                                      <ArrowRightLeft className="w-3 h-3" />
                                      <span>{donor.assignedDays >= 7 ? 'この人と交代(休日作成)' : 'この人と交代'}</span>
                                    </button>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* モーダルフッター */}
            <div className="bg-slate-100 p-4 border-t border-slate-200 flex justify-between items-center shrink-0">
              <span className="text-xs text-slate-500 font-medium">
                配置したシフトは「下書き」状態となり、後から手動微調整も可能です
              </span>
              <button
                onClick={() => setRescueStaffId(null)}
                className="bg-white hover:bg-slate-200 text-slate-700 border border-slate-300 font-bold px-4 py-2 rounded-xl text-xs transition cursor-pointer"
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🏢 正社員シフト個別先入れエディタ（曜日固定完全撤廃・日別変動シフト対応） */}
      {isStaffPresetModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 animate-fade-in">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-5xl overflow-hidden border border-slate-200 animate-in fade-in flex flex-col max-h-[92vh]">
            {/* モーダルヘッダー */}
            <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 p-4 sm:p-5 text-white flex justify-between items-start shrink-0">
              <div>
                <div className="inline-flex items-center gap-1.5 bg-indigo-500/20 text-indigo-300 border border-indigo-400/30 px-2.5 py-0.5 rounded-full text-xs font-black tracking-wider uppercase mb-1">
                  <Briefcase className="w-3.5 h-3.5 text-indigo-300" />
                  正社員シフト先入れ（土台・骨組み作成）
                </div>
                <h2 className="text-xl sm:text-2xl font-black flex items-center gap-2">
                  <span>👔 正社員 日付別・個別シフト調整</span>
                </h2>
                <p className="text-xs text-slate-300 mt-1">
                  曜日固定ではなく、<strong className="text-amber-300">実際の日付（年月日）ごとに社員1人ずつ「公休」や「出勤時間（早番・遅番など）」を細かく調整</strong>できます。<br />
                  同日に出勤する他社員の状況も確認しながら、責任者不在のない確実な土台を作成できます。
                </p>
              </div>
              <button 
                onClick={() => setIsStaffPresetModalOpen(false)} 
                className="text-white/80 hover:text-white hover:bg-white/10 p-1.5 rounded-full transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* モーダルコンテンツ（スクロール可能） */}
            <div className="p-4 sm:p-5 space-y-4 bg-slate-50/50 overflow-y-auto grow">
              {/* 上部：対象期間 ＆ 社員切り替えセレクター */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-500 flex items-center gap-1">
                      <Calendar className="w-4 h-4 text-indigo-600" />
                      対象期間:
                    </span>
                    <span className="text-xs font-black text-indigo-900 bg-indigo-50 px-2.5 py-1 rounded-lg border border-indigo-200">
                      {format(startDate, 'yyyy年M月d日(E)', { locale: ja })} 〜 {format(endDate, 'M月d日(E)', { locale: ja })}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 font-bold">
                    正社員スタッフ: <span className="text-indigo-700 font-black">{fullTimeEmployees.length}</span> 名
                  </div>
                </div>

                {/* 社員選択タブ */}
                <div>
                  <div className="text-xs font-bold text-slate-600 mb-2 flex items-center gap-1">
                    <User className="w-3.5 h-3.5 text-indigo-600" />
                    <span>調整する社員を選択してください（1人ずつじっくり調整できます）:</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {fullTimeEmployees.map(emp => {
                      const isSelected = (selectedStaffId || fullTimeEmployees[0]?.id) === emp.id;
                      const empConfig = staffDateConfigs[emp.id] || {};
                      const dates = eachDayOfInterval({ start: startDate, end: endDate });
                      const offCount = dates.filter(d => empConfig[format(d, 'yyyy-MM-dd')]?.isOff).length;
                      const workCount = dates.length - offCount;

                      return (
                        <button
                          key={emp.id}
                          type="button"
                          onClick={() => setSelectedStaffId(emp.id)}
                          className={`px-3 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
                            isSelected 
                              ? 'bg-indigo-600 text-white shadow-md ring-2 ring-indigo-400 scale-102' 
                              : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200'
                          }`}
                        >
                          <div className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black ${
                            isSelected ? 'bg-white text-indigo-700' : 'bg-slate-200 text-slate-700'
                          }`}>
                            {emp.name.charAt(0)}
                          </div>
                          <span>{emp.name}</span>
                          <span className={`text-[10px] px-1.5 py-0.2 rounded font-bold ${
                            isSelected ? 'bg-indigo-800 text-indigo-100' : 'bg-white text-slate-500'
                          }`}>
                            出勤{workCount}日 / 休{offCount}日
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 日別 正社員出勤バランス盤（店舗責任者不在チェッカー） */}
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-indigo-600" />
                    日付別 正社員出勤人数（責任者不在チェック）
                  </span>
                  <span className="text-[11px] text-slate-400">
                    ※赤色の日は正社員が0名（店舗に責任者不在）です
                  </span>
                </div>
                <div className="grid grid-cols-7 gap-1.5 text-center">
                  {eachDayOfInterval({ start: startDate, end: endDate }).map(d => {
                    const dStr = format(d, 'yyyy-MM-dd');
                    const count = dateStaffCountsMap[dStr] || 0;
                    const isZero = count === 0;
                    const dow = d.getDay();
                    return (
                      <div 
                        key={dStr} 
                        className={`p-2 rounded-xl border transition ${
                          isZero 
                            ? 'bg-rose-50 border-rose-300 text-rose-700 font-black ring-2 ring-rose-400/50' 
                            : count === 1 
                              ? 'bg-amber-50 border-amber-200 text-amber-800' 
                              : 'bg-indigo-50/40 border-indigo-100 text-indigo-900'
                        }`}
                      >
                        <div className={`text-xs font-bold ${dow === 0 ? 'text-rose-600' : dow === 6 ? 'text-blue-600' : 'text-slate-700'}`}>
                          {format(d, 'M/d(E)', { locale: ja })}
                        </div>
                        <div className="text-sm font-black mt-0.5">
                          {count}名
                        </div>
                        <div className="text-[10px] mt-0.5">
                          {isZero ? (
                            <span className="text-rose-600 font-black animate-pulse">⚠️ 不在!</span>
                          ) : (
                            <span className="text-slate-500 font-medium">出勤</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 選択中社員の「日付別シフト調整カードリスト」 */}
              {(() => {
                const currentStaff = fullTimeEmployees.find(e => e.id === (selectedStaffId || fullTimeEmployees[0]?.id)) || fullTimeEmployees[0];
                if (!currentStaff) return null;

                const currentEmpConfigs = staffDateConfigs[currentStaff.id] || {};
                const dates = eachDayOfInterval({ start: startDate, end: endDate });
                const offCount = dates.filter(d => currentEmpConfigs[format(d, 'yyyy-MM-dd')]?.isOff).length;
                const workCount = dates.length - offCount;

                // 週間合計労働時間
                let totalMinutes = 0;
                dates.forEach(d => {
                  const conf = currentEmpConfigs[format(d, 'yyyy-MM-dd')];
                  if (conf && !conf.isOff) {
                    const [sh, sm] = conf.startTime.split(':').map(Number);
                    const [eh, em] = conf.endTime.split(':').map(Number);
                    let diff = (eh * 60 + em) - (sh * 60 + sm);
                    if (diff < 0) diff += 24 * 60;
                    totalMinutes += diff;
                  }
                });
                const totalHours = Math.round((totalMinutes / 60) * 10) / 10;

                return (
                  <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
                    {/* 選択中社員の情報ヘッダー */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-indigo-50/50 p-3 rounded-xl border border-indigo-100">
                      <div className="flex items-center gap-2">
                        <span className="text-base font-black text-indigo-950 flex items-center gap-1.5">
                          <span>👤 {currentStaff.name} のシフト設定</span>
                        </span>
                        <span className="text-[11px] bg-indigo-600 text-white font-black px-2 py-0.5 rounded-full">
                          正社員
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-xs font-bold">
                        <span className="text-slate-600">
                          週出勤: <strong className="text-indigo-700 text-sm">{workCount}日</strong>
                        </span>
                        <span className="text-slate-600">
                          週公休: <strong className="text-rose-600 text-sm">{offCount}日</strong>
                        </span>
                        <span className="text-slate-600">
                          合計勤務: <strong className="text-slate-900 text-sm">{totalHours}h</strong>
                        </span>
                      </div>
                    </div>

                    {/* 一括時間アシストバー */}
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100/80 px-3 py-2 rounded-xl text-xs">
                      <span className="font-bold text-slate-600 flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-indigo-600" />
                        <span>{currentStaff.name} の全出勤日を一括で同じ時間帯に統一:</span>
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {PRESET_TIME_SLOTS.map(slot => (
                          <button
                            key={slot.label}
                            type="button"
                            onClick={() => applyTimeToAllDays(currentStaff.id, slot.start, slot.end)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${slot.badge}`}
                            title={`全出勤日を ${slot.label} (${slot.start}〜${slot.end}) に一括設定`}
                          >
                            全日程を{slot.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* 日付別カードリスト */}
                    <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
                      {dates.map(d => {
                        const dStr = format(d, 'yyyy-MM-dd');
                        const dayConf = currentEmpConfigs[dStr] || { isOff: false, startTime: '09:00', endTime: '18:00' };
                        const dow = d.getDay();
                        const isSun = dow === 0;
                        const isSat = dow === 6;

                        // 同日出勤の他正社員
                        const otherStaffStatus = fullTimeEmployees
                          .filter(e => e.id !== currentStaff.id)
                          .map(e => {
                            const conf = staffDateConfigs[e.id]?.[dStr];
                            const isOff = conf ? conf.isOff : false;
                            return {
                              name: e.name,
                              isOff,
                              time: conf ? `${conf.startTime}-${conf.endTime}` : '09:00-18:00'
                            };
                          });
                        const workingOthers = otherStaffStatus.filter(s => !s.isOff);

                        return (
                          <div 
                            key={dStr}
                            className={`p-3 rounded-xl border transition flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                              dayConf.isOff 
                                ? 'bg-rose-50/50 border-rose-200' 
                                : 'bg-slate-50/70 hover:bg-slate-50 border-slate-200'
                            }`}
                          >
                            {/* 日付 ＆ 公休切替ボタン */}
                            <div className="flex items-center gap-3 min-w-[210px]">
                              <div className="flex flex-col">
                                <span className={`text-sm font-black ${
                                  isSun ? 'text-rose-600' : isSat ? 'text-blue-600' : 'text-slate-800'
                                }`}>
                                  {format(d, 'M月d日 (E)', { locale: ja })}
                                </span>
                                <span className="text-[10px] text-slate-400">
                                  {format(d, 'yyyy-MM-dd')}
                                </span>
                              </div>

                              <button
                                type="button"
                                onClick={() => toggleStaffDateOff(currentStaff.id, dStr)}
                                className={`px-3 py-1 rounded-lg text-xs font-black transition cursor-pointer flex items-center gap-1 ${
                                  dayConf.isOff 
                                    ? 'bg-rose-500 text-white shadow-xs' 
                                    : 'bg-white text-slate-600 hover:bg-slate-200 border border-slate-300'
                                }`}
                              >
                                <span>{dayConf.isOff ? '🔴 公休（休み）' : '⚪ 出勤'}</span>
                              </button>
                            </div>

                            {/* 出勤の場合：クイックパレット ＆ 時間入力 */}
                            {!dayConf.isOff ? (
                              <div className="flex flex-wrap items-center gap-2 grow">
                                {/* クイック時間パレット */}
                                <div className="flex items-center gap-1">
                                  {PRESET_TIME_SLOTS.map(slot => (
                                    <button
                                      key={slot.label}
                                      type="button"
                                      onClick={() => setStaffDateSlot(currentStaff.id, dStr, slot.start, slot.end)}
                                      className={`px-2 py-1 rounded-md text-[11px] font-bold border transition cursor-pointer ${slot.badge} ${
                                        dayConf.startTime === slot.start && dayConf.endTime === slot.end
                                          ? 'ring-2 ring-indigo-500 font-black'
                                          : ''
                                      }`}
                                      title={`${slot.label} (${slot.start}〜${slot.end}) を適用`}
                                    >
                                      {slot.label}
                                    </button>
                                  ))}
                                </div>

                                {/* 直接時間変更 */}
                                <div className="flex items-center gap-1 text-xs bg-white px-2 py-1 rounded-lg border border-slate-300">
                                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                                  <input 
                                    type="time" 
                                    value={dayConf.startTime} 
                                    onChange={e => updateStaffDateTimeField(currentStaff.id, dStr, 'startTime', e.target.value)}
                                    className="text-xs font-bold text-slate-800 text-center w-16"
                                  />
                                  <span className="text-slate-400">〜</span>
                                  <input 
                                    type="time" 
                                    value={dayConf.endTime} 
                                    onChange={e => updateStaffDateTimeField(currentStaff.id, dStr, 'endTime', e.target.value)}
                                    className="text-xs font-bold text-slate-800 text-center w-16"
                                  />
                                </div>
                              </div>
                            ) : (
                              <div className="grow text-xs font-bold text-rose-600 flex items-center gap-1">
                                <span>✨ この日は公休（休み）です</span>
                              </div>
                            )}

                            {/* 同日出勤の他正社員プレビュー */}
                            <div className="text-[11px] text-slate-500 shrink-0 md:text-right">
                              {workingOthers.length > 0 ? (
                                <span className="inline-flex items-center gap-1 bg-white px-2 py-0.5 rounded border border-slate-200">
                                  <Users className="w-3 h-3 text-indigo-600" />
                                  同日出勤: {workingOthers.map(o => `${o.name}(${o.time})`).join(', ')}
                                </span>
                              ) : (
                                <span className="text-rose-600 font-bold bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                                  ⚠️ 他の社員出勤なし（{dayConf.isOff ? '責任者ゼロ！' : 'ワンオペ'}）
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* モーダルフッター */}
            <div className="bg-slate-100 p-4 border-t border-slate-200 flex justify-between items-center shrink-0">
              <button
                onClick={() => setIsStaffPresetModalOpen(false)}
                className="bg-white hover:bg-slate-200 text-slate-700 border border-slate-300 font-bold px-4 py-2.5 rounded-xl text-xs transition cursor-pointer"
              >
                キャンセル
              </button>
              <button
                disabled={isPresetting || fullTimeEmployees.length === 0}
                onClick={handlePresetFullTimeEmployees}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-black px-6 py-2.5 rounded-xl text-xs shadow-md transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isPresetting ? (
                  <>
                    <div className="animate-spin w-4 h-4 border-2 border-white/30 border-t-white rounded-full"></div>
                    <span>先入れ配置中...</span>
                  </>
                ) : (
                  <>
                    <Briefcase className="w-4 h-4" />
                    <span>正社員 {fullTimeEmployees.length}名 のシフトを先入れ配置する（確定枠）</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 📋 確定版シフトカレンダー（店舗貼り出し・印刷用）モーダル */}
      <ConfirmedShiftCalendarModal 
        isOpen={isConfirmedCalendarOpen} 
        onClose={() => setIsConfirmedCalendarOpen(false)} 
        shifts={shifts}
        users={users}
        startDate={startDate}
        endDate={endDate}
        roles={roles}
      />

      {/* 📢 確定シフト LINE一括送信確認モーダル（周瑜＆陸遜監修・現場最強機能） */}
      {isLineSendModalOpen && (() => {
        const linkedStaff = lineStaffList.filter(s => s.isLineLinked);
        const unlinkedStaff = lineStaffList.filter(s => !s.isLineLinked);
        const activePreviewStaff = lineStaffList.find(s => s.userId === selectedPreviewStaffId) || lineStaffList[0];
        const periodLabel = `${format(startDate, 'yyyy年M月d日')} 〜 ${format(endDate, 'M月d日')}`;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-150">
            <div className="bg-white rounded-3xl text-left overflow-hidden shadow-2xl w-full max-w-4xl flex flex-col border border-slate-200 max-h-[92vh]">
              {/* モーダルヘッダー */}
              <div className="bg-gradient-to-r from-emerald-600 via-teal-600 to-indigo-600 p-5 text-white flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center text-white">
                    <MessageSquare className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-base font-black flex items-center gap-2">
                      📢 確定シフト LINE個別一括送信
                    </h3>
                    <p className="text-xs text-emerald-100 mt-0.5">
                      対象期間: <strong>{periodLabel}</strong> {selectedDepartment !== 'all' && `（${selectedDepartment}）`}
                    </p>
                  </div>
                </div>
                <button 
                  onClick={() => setIsLineSendModalOpen(false)} 
                  className="p-1.5 rounded-full hover:bg-white/20 text-white transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* サマリーカード */}
              <div className="p-4 bg-slate-50 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-3 gap-3 shrink-0">
                <div className="bg-white p-3 rounded-2xl border border-emerald-200 shadow-2xs">
                  <div className="text-[11px] font-bold text-slate-500">送信対象（連携済み）</div>
                  <div className="text-lg font-black text-emerald-700 mt-0.5 flex items-baseline gap-1">
                    {linkedStaff.length} <span className="text-xs font-normal text-slate-500">名</span>
                  </div>
                  <div className="text-[10px] text-emerald-600 font-bold mt-0.5">即座にLINEへ個別送信</div>
                </div>

                <div className="bg-white p-3 rounded-2xl border border-slate-200 shadow-2xs">
                  <div className="text-[11px] font-bold text-slate-500">LINE未連携スタッフ</div>
                  <div className="text-lg font-black text-slate-400 mt-0.5 flex items-baseline gap-1">
                    {unlinkedStaff.length} <span className="text-xs font-normal text-slate-500">名</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">送信スキップ（要QR登録）</div>
                </div>

                <div className="bg-white p-3 rounded-2xl border border-slate-200 shadow-2xs col-span-2 sm:col-span-1">
                  <div className="text-[11px] font-bold text-slate-500">期間内の確定出勤枠</div>
                  <div className="text-lg font-black text-indigo-700 mt-0.5 flex items-baseline gap-1">
                    {lineStaffList.reduce((sum, s) => sum + s.shiftCount, 0)} <span className="text-xs font-normal text-slate-500">枠</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">各人の予定だけを抽出</div>
                </div>
              </div>

              {/* メインエリア：スタッフ選択 ＆ スマホLINEプレビュー */}
              <div className="flex-1 overflow-hidden grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-slate-200">
                {/* 左：スタッフリスト */}
                <div className="md:col-span-5 p-4 overflow-y-auto space-y-2 max-h-[45vh] md:max-h-none">
                  <div className="text-xs font-bold text-slate-700 mb-2 flex items-center justify-between">
                    <span>送信対象スタッフ一覧:</span>
                    <span className="text-[10px] text-slate-400">クリックでプレビュー</span>
                  </div>

                  {lineStaffList.map(s => {
                    const isSelected = activePreviewStaff?.userId === s.userId;

                    return (
                      <div
                        key={s.userId}
                        onClick={() => setSelectedPreviewStaffId(s.userId)}
                        className={`p-3 rounded-2xl border text-xs cursor-pointer transition flex items-center justify-between gap-2 ${
                          isSelected
                            ? 'bg-emerald-50 border-emerald-400 ring-2 ring-emerald-200'
                            : 'bg-white hover:bg-slate-50 border-slate-200'
                        }`}
                      >
                        <div>
                          <div className="font-black text-slate-800 flex items-center gap-1.5">
                            <span>{s.name}</span>
                            {s.isLineLinked ? (
                              <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded border border-emerald-300">
                                🟢 連携済
                              </span>
                            ) : (
                              <span className="text-[10px] font-bold bg-slate-100 text-slate-500 px-1.5 py-0.2 rounded border border-slate-300">
                                ⚪ 未連携
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {s.storeName ? `${s.storeName}所属` : '店舗未設定'}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <span className="font-black text-slate-800">{s.shiftCount}日</span>
                          <span className="text-[10px] text-slate-400 ml-1">({s.totalHours}h)</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* 右：スマホLINEトーク画面風プレビュー */}
                <div className="md:col-span-7 p-4 bg-slate-100/60 overflow-y-auto flex flex-col items-center justify-center">
                  <div className="w-full max-w-sm bg-slate-200/80 rounded-3xl p-4 shadow-inner border border-slate-300 flex flex-col">
                    {/* スマホ上部バー */}
                    <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 mb-3 px-2">
                      <div className="flex items-center gap-1">
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>LINE 受信プレビュー</span>
                      </div>
                      <span className="text-[10px] bg-slate-300 text-slate-700 px-2 py-0.5 rounded-full">
                        {activePreviewStaff ? activePreviewStaff.name : 'スタッフ'}
                      </span>
                    </div>

                    {/* LINEトーク吹き出し */}
                    <div className="bg-[#78c257] p-3 rounded-2xl flex-1 flex flex-col gap-3 min-h-[300px]">
                      {/* 公式BOTアイコン */}
                      <div className="flex items-start gap-2">
                        <div className="w-8 h-8 rounded-full bg-slate-900 text-white flex items-center justify-center text-xs font-black shrink-0 shadow-xs">
                          労
                        </div>
                        <div className="flex flex-col gap-1 max-w-[85%]">
                          <span className="text-[10px] text-white/90 font-bold">みんなのらくまる労務 公式</span>
                          
                          {/* メッセージ本文 */}
                          <div className="bg-white rounded-2xl rounded-tl-none p-3 shadow-md text-xs text-slate-800 leading-relaxed font-sans whitespace-pre-wrap">
                            {activePreviewStaff?.messageText || 'プレビュー対象を選択してください'}
                          </div>
                          
                          <span className="text-[9px] text-white/70 self-end">
                            {format(new Date(), 'HH:mm')} 既読
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* モーダルフッター */}
              <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
                <div className="text-xs text-slate-500 font-bold">
                  ※ LINE連携済みのスタッフ（{linkedStaff.length}名）にのみ、本人の出勤予定が送信されます。
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <button 
                    type="button"
                    onClick={() => setIsLineSendModalOpen(false)} 
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-xs transition cursor-pointer"
                  >
                    キャンセル
                  </button>
                  <button 
                    type="button"
                    onClick={handleExecuteLineSend}
                    disabled={isLineSending || linkedStaff.length === 0}
                    className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-indigo-600 hover:opacity-95 text-white font-black text-xs shadow-md transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {isLineSending ? (
                      <>
                        <div className="animate-spin w-4 h-4 border-2 border-white/30 border-t-white rounded-full"></div>
                        <span>LINE送信中...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4 text-emerald-200" />
                        <span>🚀 LINE連携済み全員（{linkedStaff.length}名）に一括送信する</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 🚨 店長の神機能：緊急代打ヘルプ募集モーダル */}
      {isEmergencyModalOpen && emergencyHelpTarget && (() => {
        const linkedCandidates = emergencyCandidateStaff.filter(s => s.isLineLinked);
        const unlinkedCandidates = emergencyCandidateStaff.filter(s => !s.isLineLinked);
        const previewMsg = formatEmergencyHelpLineMessage({
          storeName: emergencyHelpTarget.storeName === 'all' ? undefined : emergencyHelpTarget.storeName,
          targetDate: emergencyHelpTarget.targetDate,
          startTime: emergencyHelpTarget.startTime,
          endTime: emergencyHelpTarget.endTime,
          role: emergencyHelpTarget.role,
          rewardNote: emergencyRewardNote,
          tenantId: tenantId
        });

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-150">
            <div className="bg-white rounded-3xl text-left overflow-hidden shadow-2xl w-full max-w-4xl flex flex-col border border-slate-200 max-h-[92vh]">
              {/* モーダルヘッダー */}
              <div className="bg-gradient-to-r from-rose-600 via-rose-500 to-amber-500 p-5 text-white flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center text-white shadow-inner">
                    <AlertTriangle className="w-6 h-6 animate-pulse" />
                  </div>
                  <div>
                    <h3 className="text-lg font-black tracking-tight">🚨 緊急代打ヘルプ一括募集（LINE）</h3>
                    <p className="text-xs text-rose-100 mt-0.5">
                      当日シフトに入っていない空きスタッフ全員へ、ワンクリックでヘルプ募集LINEを一斉送信します
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setIsEmergencyModalOpen(false)}
                  className="p-2 hover:bg-white/20 rounded-full transition text-white/80 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* サマリーカード ＆ 手当入力 */}
              <div className="p-4 bg-rose-50/50 border-b border-rose-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold bg-white px-2.5 py-1 rounded-lg border border-rose-200 text-rose-900">
                    📅 {emergencyHelpTarget.targetDate}
                  </span>
                  <span className="font-bold bg-white px-2.5 py-1 rounded-lg border border-rose-200 text-rose-900">
                    ⏰ {emergencyHelpTarget.startTime} 〜 {emergencyHelpTarget.endTime}
                  </span>
                  <span className="font-bold bg-white px-2.5 py-1 rounded-lg border border-rose-200 text-rose-900">
                    👤 役割: [{emergencyHelpTarget.role}]
                  </span>
                  {emergencyHelpTarget.storeName && emergencyHelpTarget.storeName !== 'all' && (
                    <span className="font-bold bg-white px-2.5 py-1 rounded-lg border border-rose-200 text-rose-900">
                      🏪 {emergencyHelpTarget.storeName}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-700 whitespace-nowrap">✨ 特典・手当:</span>
                  <input
                    type="text"
                    value={emergencyRewardNote}
                    onChange={(e) => setEmergencyRewardNote(e.target.value)}
                    placeholder="例: 急募手当+500円 / まかない無料"
                    className="text-xs px-3 py-1.5 rounded-xl border border-rose-200 bg-white font-medium focus:ring-2 focus:ring-rose-400 focus:outline-none w-48 sm:w-60"
                  />
                </div>
              </div>

              {/* メインエリア：対象スタッフ一覧 ＆ スマホLINEプレビュー */}
              <div className="flex-1 overflow-hidden grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-slate-200">
                {/* 左：空いているスタッフ候補 */}
                <div className="md:col-span-5 p-4 overflow-y-auto space-y-2 max-h-[45vh] md:max-h-none">
                  <div className="text-xs font-bold text-slate-700 mb-2 flex items-center justify-between">
                    <span>当日空いているスタッフ候補:</span>
                    <span className="text-[10px] text-slate-400">計 {emergencyCandidateStaff.length}名</span>
                  </div>

                  {emergencyCandidateStaff.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-400 bg-slate-50 rounded-2xl border border-slate-200">
                      当日は全員すでにシフトに入っているか、候補スタッフがいません。
                    </div>
                  ) : (
                    emergencyCandidateStaff.map(u => (
                      <div
                        key={u.id}
                        className={`p-3 rounded-2xl border text-xs flex items-center justify-between gap-2 ${
                          u.isLineLinked 
                            ? 'bg-rose-50/50 border-rose-200' 
                            : 'bg-slate-50 border-slate-200 opacity-60'
                        }`}
                      >
                        <div>
                          <div className="font-black text-slate-800 flex items-center gap-1.5">
                            <span>{u.name}</span>
                            {u.isLineLinked ? (
                              <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded border border-emerald-300">
                                🟢 送信対象
                              </span>
                            ) : (
                              <span className="text-[10px] font-bold bg-slate-200 text-slate-600 px-1.5 py-0.2 rounded">
                                ⚪ LINE未連携
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {u.store_name ? `${u.store_name}所属` : '店舗未設定'}
                          </div>
                        </div>
                        <span className="text-[11px] font-bold text-slate-600">当日休み</span>
                      </div>
                    ))
                  )}
                </div>

                {/* 右：スマホLINEトーク画面風プレビュー */}
                <div className="md:col-span-7 p-4 bg-slate-100/70 overflow-y-auto flex flex-col items-center justify-center">
                  <div className="w-full max-w-sm bg-slate-200/90 rounded-[2.5rem] p-3 shadow-xl border-4 border-slate-800">
                    <div className="w-24 h-4 bg-slate-800 rounded-full mx-auto mb-2"></div>
                    <div className="bg-[#7895b2] rounded-[1.8rem] p-3 min-h-[340px] flex flex-col justify-between shadow-inner">
                      <div>
                        <div className="text-center text-[10px] text-white/80 font-bold mb-3 bg-black/20 py-0.5 px-2 rounded-full w-fit mx-auto">
                          今日 {format(new Date(), 'HH:mm')}
                        </div>

                        <div className="flex items-start gap-2 max-w-[90%]">
                          <div className="w-7 h-7 rounded-full bg-rose-500 text-white flex items-center justify-center text-[11px] font-bold shadow-xs shrink-0">
                            🚨
                          </div>
                          <div className="bg-white rounded-2xl rounded-tl-xs p-3 shadow-md text-xs text-slate-800 leading-relaxed whitespace-pre-wrap font-sans">
                            {previewMsg}
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 bg-white/90 backdrop-blur-xs rounded-xl p-2 text-center text-[10px] text-slate-500 font-bold border border-white/50">
                        📱 スタッフのスマホLINE受信画面プレビュー
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* フッター操作バー */}
              <div className="p-4 bg-white border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
                <div className="text-xs text-slate-600 font-medium">
                  送信対象: <strong className="text-rose-600 font-black">{linkedCandidates.length}名</strong>（LINE未連携: {unlinkedCandidates.length}名）
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setIsEmergencyModalOpen(false)}
                    className="px-4 py-2.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
                  >
                    キャンセル
                  </button>

                  <button
                    onClick={handleExecuteEmergencySend}
                    disabled={isEmergencySending || linkedCandidates.length === 0}
                    className="px-5 py-2.5 bg-gradient-to-r from-rose-600 to-amber-600 hover:from-rose-700 hover:to-amber-700 text-white rounded-xl text-xs font-black shadow-md transition flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {isEmergencySending ? (
                      <>
                        <div className="animate-spin w-4 h-4 border-2 border-white/30 border-t-white rounded-full"></div>
                        <span>一斉送信中...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4 text-rose-200" />
                        <span>🚀 空いているスタッフ（{linkedCandidates.length}名）へ緊急募集を送信</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ❓ 使い方ガイドモーダル */}
      <HelpGuideModal 
        screenKey="shift_calendar" 
        isOpen={isHelpOpen} 
        onClose={() => setIsHelpOpen(false)} 
      />
    </div>
  );
};

export default ShiftCalendarView;
