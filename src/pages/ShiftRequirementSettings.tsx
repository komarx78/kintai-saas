import React, { useState, useEffect } from 'react';
import { Users, Save, ArrowLeft, Plus, Trash2, CheckCircle2, Copy, Building2, MapPin, Store, Sparkles } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import AppSwitcher from '../components/AppSwitcher';
import { HelpGuideModal } from '../components/HelpGuideModal';
import { fetchStoresUnified, getStoresFromStorage } from '../lib/storeMaster';
import { seedShiftDemoData } from '../lib/seedShiftDemoData';
import { clearShiftDemoData } from '../lib/clearShiftDemoData';

const defaultRoles = ['ホール', 'キッチン', 'レジ', '清掃'];
const patternTypes = ['平日', '土日', '祝日'];
const hours = Array.from({ length: 24 }, (_, i) => i);

interface Requirement {
  id: string;
  role: string;
  startHour: number;
  endHour: number;
  count: number;
}

const ShiftRequirementSettings: React.FC = () => {
  const navigate = useNavigate();
  const [activePattern, setActivePattern] = useState('平日');
  const [saved, setSaved] = useState(false);
  const [roles, setRoles] = useState<string[]>(defaultRoles);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [isClearing, setIsClearing] = useState(false);

  // 🏪 複数店舗セレクター用State
  const [selectedDepartment, setSelectedDepartment] = useState<string>('all');
  const [departmentsList, setDepartmentsList] = useState<string[]>([]);
  
  const [requirements, setRequirements] = useState<Record<string, Requirement[]>>({
    '平日': [],
    '土日': [],
    '祝日': []
  });

  const [newReq, setNewReq] = useState<Partial<Requirement>>({ role: 'ホール', startHour: 9, endHour: 18, count: 1 });

  useEffect(() => {
    fetchRolesAndRequirements();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDepartment]);

  const fetchRolesAndRequirements = async () => {
    try {
      const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
      if (!tenantIdData) return;

      // 1. 店舗マスタ（store_masters）から純粋な店舗リストを取得（総務・人事等の本部部門は除外）
      let storeNames: string[] = [];
      try {
        const loadedStores = await fetchStoresUnified(tenantIdData);
        storeNames = loadedStores.map(s => s.name).filter(Boolean);
      } catch {
        storeNames = getStoresFromStorage(tenantIdData).map(s => s.name).filter(Boolean);
      }
      setDepartmentsList(storeNames);

      // 2. 役割マスタの取得
      const { data: rolesData } = await supabase
        .from('shift_roles')
        .select('name')
        .eq('tenant_id', tenantIdData)
        .order('display_order');
      
      if (rolesData && rolesData.length > 0) {
        const fetchedRoles = rolesData.map(r => r.name);
        setRoles(fetchedRoles);
        if (!fetchedRoles.includes(newReq.role || '')) {
          setNewReq(prev => ({ ...prev, role: fetchedRoles[0] }));
        }
      }

      // 3. 必要枠の取得（店舗別DB優先、フォールバック付き）
      const targetStore = selectedDepartment === 'all' ? null : selectedDepartment;
      
      let query = supabase
        .from('advanced_shift_requirements')
        .select('*')
        .eq('tenant_id', tenantIdData)
        .is('target_date', null);

      if (targetStore) {
        query = query.eq('store_name', targetStore);
      } else {
        query = query.is('store_name', null);
      }

      const { data: storeDbData, error: queryErr } = await query;
      if (queryErr) {
        console.warn('Store requirements DB query note:', queryErr);
      }
      let data = storeDbData;

      // 店舗別レコードがDBにまだない場合、全社共通レコードを再取得試行
      if ((!data || data.length === 0) && targetStore) {
        const { data: allData } = await supabase
          .from('advanced_shift_requirements')
          .select('*')
          .eq('tenant_id', tenantIdData)
          .is('target_date', null)
          .is('store_name', null);
        if (allData && allData.length > 0) {
          data = allData;
        } else {
          // LocalStorageキャッシュフォールバック
          const storeKey = `shift_reqs_${tenantIdData}_${selectedDepartment}`;
          const cachedStoreReqs = localStorage.getItem(storeKey);
          if (cachedStoreReqs) {
            try {
              const parsed = JSON.parse(cachedStoreReqs);
              setRequirements(parsed);
              return;
            } catch {}
          }
        }
      }

      const newReqs: Record<string, Requirement[]> = { '平日': [], '土日': [], '祝日': [] };
      if (data && data.length > 0) {
        // 重複登録されている曜日（例: 平日は1〜5）を1つのパターン枠として重複排除して読み込む
        const seenKeys = {
          '平日': new Set<string>(),
          '土日': new Set<string>(),
          '祝日': new Set<string>()
        };

        data.forEach(row => {
          let pattern: '平日' | '土日' | '祝日' | null = null;
          if (row.day_of_week >= 1 && row.day_of_week <= 5) pattern = '平日';
          else if (row.day_of_week === 0 || row.day_of_week === 6) pattern = '土日';
          else if (row.day_of_week === 7) pattern = '祝日';

          if (pattern) {
            const startH = parseInt(row.start_time.split(':')[0], 10);
            const endH = parseInt(row.end_time.split(':')[0], 10);
            const key = `${row.role}_${startH}_${endH}_${row.required_count}`;

            if (!seenKeys[pattern].has(key)) {
              seenKeys[pattern].add(key);
              newReqs[pattern].push({
                id: row.id || `${Date.now()}_${Math.random()}`,
                role: row.role,
                startHour: startH,
                endHour: endH,
                count: row.required_count
              });
            }
          }
        });

        // supabase.from('advanced_shift_requirements') から取得した最新DBデータをローカルキャッシュにも同期
        const storeKey = `shift_reqs_${tenantIdData}_${selectedDepartment}`;
        localStorage.setItem(storeKey, JSON.stringify(newReqs));
      }

      // もしDBに枠がない、または土日・祝日が空の場合は標準枠（ホール/キッチン/レジ/清掃）を自動補完して消去を防止
      const defaultStandardReqs: Requirement[] = [
        { id: 'def_hall', role: 'ホール', startHour: 9, endHour: 18, count: 1 },
        { id: 'def_kitchen', role: 'キッチン', startHour: 9, endHour: 18, count: 1 },
        { id: 'def_register', role: 'レジ', startHour: 9, endHour: 18, count: 2 },
        { id: 'def_clean_morning', role: '清掃', startHour: 7, endHour: 10, count: 1 },
        { id: 'def_clean_evening', role: '清掃', startHour: 19, endHour: 22, count: 1 }
      ];

      if (newReqs['平日'].length === 0) {
        newReqs['平日'] = defaultStandardReqs.map(r => ({ ...r, id: `weekday_${r.id}` }));
      }
      if (newReqs['土日'].length === 0) {
        newReqs['土日'] = newReqs['平日'].map(r => ({ ...r, id: `weekend_${r.id}` }));
      }
      if (newReqs['祝日'].length === 0) {
        newReqs['祝日'] = newReqs['平日'].map(r => ({ ...r, id: `holiday_${r.id}` }));
      }

      setRequirements(newReqs);
    } catch (err) {
      console.error(err);
    }
  };

  // ドラッグ操作の状態
  const [dragState, setDragState] = useState<{
    type: 'create' | 'resize-start' | 'resize-end' | 'move';
    role: string;
    reqId?: string;
    initialStartHour: number;
    initialEndHour: number;
    startHour: number;
    endHour: number;
    originHour: number;
  } | null>(null);

  // マウスX座標から時間（0〜24）への変換ヘルパー
  const getHourFromEvent = (e: MouseEvent | React.MouseEvent, containerEl: HTMLElement): number => {
    const rect = containerEl.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const rawHour = Math.floor((x / rect.width) * 24);
    return Math.max(0, Math.min(23, rawHour));
  };

  // 全体マウスムーブ＆アップのリスナー（ドラッグ中の滑らかな追従）
  useEffect(() => {
    if (!dragState) return;

    const handleWindowMouseMove = (e: MouseEvent) => {
      const containerEl = document.getElementById(`role-timeline-${dragState.role}`);
      if (!containerEl) return;

      const currentHour = getHourFromEvent(e, containerEl);

      if (dragState.type === 'create') {
        const s = Math.min(dragState.originHour, currentHour);
        const end = Math.max(dragState.originHour, currentHour) + 1;
        setDragState(prev => prev ? ({ ...prev, startHour: s, endHour: Math.min(24, end) }) : null);
      } else if (dragState.type === 'resize-start') {
        if (currentHour < dragState.initialEndHour) {
          setDragState(prev => prev ? ({ ...prev, startHour: currentHour }) : null);
        }
      } else if (dragState.type === 'resize-end') {
        const end = Math.max(dragState.initialStartHour + 1, Math.min(24, currentHour + 1));
        setDragState(prev => prev ? ({ ...prev, endHour: end }) : null);
      } else if (dragState.type === 'move') {
        const duration = dragState.initialEndHour - dragState.initialStartHour;
        const delta = currentHour - dragState.originHour;
        let newStart = dragState.initialStartHour + delta;
        let newEnd = newStart + duration;

        if (newStart < 0) {
          newStart = 0;
          newEnd = duration;
        }
        if (newEnd > 24) {
          newEnd = 24;
          newStart = 24 - duration;
        }
        setDragState(prev => prev ? ({ ...prev, startHour: newStart, endHour: newEnd }) : null);
      }
    };

    const handleWindowMouseUp = () => {
      if (!dragState) return;

      if (dragState.type === 'create') {
        if (dragState.endHour > dragState.startHour) {
          const newId = `${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
          const created: Requirement = {
            id: newId,
            role: dragState.role,
            startHour: dragState.startHour,
            endHour: dragState.endHour,
            count: 1
          };
          setRequirements(prev => ({
            ...prev,
            [activePattern]: [...(prev[activePattern] || []), created]
          }));
        }
      } else if (dragState.reqId) {
        setRequirements(prev => ({
          ...prev,
          [activePattern]: (prev[activePattern] || []).map(r => 
            r.id === dragState.reqId 
              ? { ...r, startHour: dragState.startHour, endHour: dragState.endHour }
              : r
          )
        }));
      }

      setDragState(null);
    };

    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('mouseup', handleWindowMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
    };
  }, [dragState, activePattern]);

  // 人数の加算・減算
  const handleUpdateCount = (id: string, delta: number) => {
    setRequirements(prev => ({
      ...prev,
      [activePattern]: (prev[activePattern] || []).map(r => {
        if (r.id === id) {
          const nextCount = Math.max(1, r.count + delta);
          return { ...r, count: nextCount };
        }
        return r;
      })
    }));
  };

  const handleAdd = () => {
    if (newReq.startHour! >= newReq.endHour!) {
      alert("終了時間は開始時間より後にしてください。");
      return;
    }
    const req: Requirement = { 
      id: Date.now().toString(), 
      role: newReq.role || roles[0] || 'ホール', 
      startHour: newReq.startHour!, 
      endHour: newReq.endHour!, 
      count: newReq.count || 1 
    };
    setRequirements({
      ...requirements,
      [activePattern]: [...(requirements[activePattern] || []), req]
    });
  };

  const handleRemove = (id: string) => {
    setRequirements({
      ...requirements,
      [activePattern]: (requirements[activePattern] || []).filter(r => r.id !== id)
    });
  };

  // 他のパターン（平日・土日・祝日）からシフト枠を丸ごとコピー
  const handleCopyPattern = (sourcePattern: string) => {
    const sourceList = requirements[sourcePattern] || [];
    if (sourceList.length === 0) {
      alert(`「${sourcePattern}」には現在設定されている必要枠がありません。`);
      return;
    }

    const currentCount = (requirements[activePattern] || []).length;
    if (currentCount > 0) {
      if (!window.confirm(`「${sourcePattern}」の設定（${sourceList.length}件）を「${activePattern}」にコピーしますか？\n（※現在の「${activePattern}」の設定は上書きされます）`)) {
        return;
      }
    }

    const cloned = sourceList.map(item => ({
      ...item,
      id: `${Date.now()}_${Math.random().toString(36).substring(2, 7)}`
    }));

    setRequirements({
      ...requirements,
      [activePattern]: cloned
    });

    alert(`✨「${sourcePattern}」の必要シフト枠（${cloned.length}件）を「${activePattern}」にコピーしました！\n調整後、「設定を保存」ボタンを押してください。`);
  };

  const handleSave = async () => {
    try {
      const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
      if (!tenantIdData) return;

      const targetStore = selectedDepartment === 'all' ? null : selectedDepartment;

      // 該当店舗（または全社共通）の既存レコードのみを安全に削除（他店舗の要件を巻き込まない）
      let delQuery = supabase
        .from('advanced_shift_requirements')
        .delete()
        .eq('tenant_id', tenantIdData)
        .is('target_date', null);

      if (targetStore) {
        delQuery = delQuery.eq('store_name', targetStore);
      } else {
        delQuery = delQuery.is('store_name', null);
      }

      const { error: deleteError } = await delQuery;
      if (deleteError) {
        console.warn('Requirement delete note:', deleteError);
      }

      const insertData: any[] = [];
      const createRow = (req: Requirement, dow: number) => ({
        tenant_id: tenantIdData,
        store_name: targetStore,
        day_of_week: dow,
        role: req.role,
        required_count: req.count,
        start_time: `${req.startHour.toString().padStart(2, '0')}:00:00`,
        end_time: `${req.endHour.toString().padStart(2, '0')}:00:00`
      });

      // 平日 (月〜金: 1〜5)
      const weekdayReqs = requirements['平日'] || [];
      const weekendReqs = (requirements['土日'] && requirements['土日'].length > 0) ? requirements['土日'] : weekdayReqs;
      const holidayReqs = (requirements['祝日'] && requirements['祝日'].length > 0) ? requirements['祝日'] : weekdayReqs;

      weekdayReqs.forEach(req => {
        [1, 2, 3, 4, 5].forEach(dow => insertData.push(createRow(req, dow)));
      });
      // 土日 (日: 0, 土: 6)
      weekendReqs.forEach(req => {
        [0, 6].forEach(dow => insertData.push(createRow(req, dow)));
      });
      // 祝日 (7)
      holidayReqs.forEach(req => {
        insertData.push(createRow(req, 7));
      });

      if (insertData.length > 0) {
        const { error: insertError } = await supabase
          .from('advanced_shift_requirements')
          .insert(insertData);
        if (insertError) {
          // store_name カラムが未配備の場合の安全フォールバック
          const stripped = insertData.map(({ store_name: _sn, ...rest }) => rest);
          const { error: retryError } = await supabase
            .from('advanced_shift_requirements')
            .insert(stripped);
          if (retryError) throw retryError;
        }
      }

      // 店舗別の必要枠キャッシュへのバックアップ保存
      const storeKey = `shift_reqs_${tenantIdData}_${selectedDepartment}`;
      localStorage.setItem(storeKey, JSON.stringify(requirements));

      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      alert(`「${selectedDepartment === 'all' ? '全社共通' : selectedDepartment}」の必要人数枠設定を保存しました！`);
      fetchRolesAndRequirements();
    } catch (err) {
      console.error(err);
      alert('保存に失敗しました');
    }
  };

  // 🎲 検証用ダミーデータ自動投入ハンドラー
  const handleSeedDemoData = async () => {
    if (!window.confirm('【検証用ダミーデータ自動投入】\n\n全スタッフを「新宿店・渋谷店・池袋店」に均等配属し、各店舗の必要人数枠（早番・遅番など）とスタッフのシフト希望データを一括投入します。\n実行してよろしいですか？')) {
      return;
    }
    setIsSeeding(true);
    try {
      const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
      if (!tenantIdData) throw new Error('テナント情報の取得に失敗しました');
      const result = await seedShiftDemoData(tenantIdData);
      alert(`✨ ${result.message}\n\n【店舗別配属人数】\n・新宿店: ${result.storeCounts['新宿店'] || 0}名\n・渋谷店: ${result.storeCounts['渋谷店'] || 0}名\n・池袋店: ${result.storeCounts['池袋店'] || 0}名\n\n各店舗のタブを切り替えて設定内容をご確認ください！`);
      await fetchRolesAndRequirements();
    } catch (err: any) {
      console.error('Seed demo error:', err);
      alert(`ダミーデータ投入に失敗しました: ${err.message || err}`);
    } finally {
      setIsSeeding(false);
    }
  };

  // 🧹 検証用ダミーデータ安全消去ハンドラー（本番保護型）
  const handleClearDemoData = async () => {
    if (!window.confirm('【検証用ダミーデータ安全消去】\n\n・下書き/確定シフトデータ\n・検証用シフト希望データ\n・ダミー店舗の必要人数枠\n・ローカルキャッシュ\nを安全に全消去します。\n\n※ 社員アカウントや会社情報は一切削除されません。\n実行してよろしいですか？')) {
      return;
    }
    setIsClearing(true);
    try {
      const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
      if (!tenantIdData) throw new Error('テナント情報の取得に失敗しました');
      const result = await clearShiftDemoData(tenantIdData);
      alert(`🧹 ${result.message}`);
      setSelectedDepartment('all');
      await fetchRolesAndRequirements();
    } catch (err: any) {
      console.error('Clear demo error:', err);
      alert(`ダミーデータ消去に失敗しました: ${err.message || err}`);
    } finally {
      setIsClearing(false);
    }
  };

  const currentReqs = requirements[activePattern] || [];

  return (
    <div className="min-h-screen bg-gradient-to-br from-indigo-100 via-purple-50 to-blue-100 relative overflow-hidden font-sans text-slate-800 select-none">
      <div className="relative z-10 max-w-6xl mx-auto px-4 py-8">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center space-x-4">
            <button onClick={() => navigate('/shift/admin')} className="p-2 bg-white/40 hover:bg-white/60 backdrop-blur-md rounded-full transition-all shadow-sm cursor-pointer">
              <ArrowLeft className="w-5 h-5 text-indigo-700" />
            </button>
            <h1 className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-indigo-600 to-purple-600 flex items-center">
              <Users className="w-8 h-8 mr-3 text-indigo-600" />
              必要シフト枠設定
            </h1>
          </div>
          <div className="flex items-center space-x-3">
            <button 
              onClick={handleSave}
              className="flex items-center px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-lg hover:shadow-xl transition-all font-medium cursor-pointer"
            >
              {saved ? <CheckCircle2 className="w-5 h-5 mr-2" /> : <Save className="w-5 h-5 mr-2" />}
              {saved ? '保存しました' : '設定を保存'}
            </button>

            <button
              onClick={() => setIsHelpOpen(true)}
              className="bg-white/80 hover:bg-white text-indigo-700 border border-indigo-200 px-4 py-2.5 rounded-xl flex items-center space-x-1.5 transition font-bold text-sm shadow-sm cursor-pointer"
              title="必要枠設定の目的とガントチャート操作ガイドを見る"
            >
              <span className="text-base">❓</span>
              <span>使い方ガイド</span>
            </button>

            <AppSwitcher currentApp="shift" role="admin" />
          </div>
        </div>

        {/* 🏪 対象店舗セレクターバー */}
        <div className="bg-white/80 backdrop-blur-md border border-white/60 rounded-2xl p-3 mb-6 shadow-sm flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center flex-wrap gap-2">
            <div className="flex items-center text-slate-700 font-bold text-xs mr-2">
              <Building2 className="w-4 h-4 text-indigo-600 mr-1.5" />
              <span>設定対象店舗:</span>
            </div>

            <button
              onClick={() => setSelectedDepartment('all')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                selectedDepartment === 'all'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white/70 hover:bg-white text-slate-700 border border-slate-200'
              }`}
            >
              <Store className="w-3.5 h-3.5" />
              <span>全社共通枠（基本）</span>
            </button>

            {departmentsList.map(deptName => {
              const isSelected = selectedDepartment === deptName;
              return (
                <button
                  key={deptName}
                  onClick={() => setSelectedDepartment(deptName)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'bg-white/70 hover:bg-white text-slate-700 border border-slate-200'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>{deptName}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={handleSeedDemoData}
              disabled={isSeeding}
              className="bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white font-bold text-xs px-3 py-1.5 rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
              title="全スタッフを新宿・渋谷・池袋にダミー配属し、各店舗の必要時間枠とシフト希望を一括投入します"
            >
              {isSeeding ? (
                <>
                  <div className="animate-spin w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full"></div>
                  <span>投入中...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                  <span>🎲 ダミー投入</span>
                </>
              )}
            </button>

            <button
              onClick={handleClearDemoData}
              disabled={isClearing}
              className="bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 font-bold text-xs px-3 py-1.5 rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
              title="検証用で投入した下書きシフト・希望データ・ダミー店舗枠を一括消去します（社員アカウントや会社情報は完全に保護されます）"
            >
              {isClearing ? (
                <>
                  <div className="animate-spin w-3.5 h-3.5 border-2 border-rose-600 border-t-transparent rounded-full"></div>
                  <span>消去中...</span>
                </>
              ) : (
                <>
                  <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                  <span>🧹 ダミー消去</span>
                </>
              )}
            </button>

            <div className="text-xs text-indigo-800 font-medium bg-indigo-50/80 px-3 py-1 rounded-lg border border-indigo-100">
              {selectedDepartment === 'all' ? '※ 全店舗に適用される基本枠です' : `※ 【${selectedDepartment}】専用の必要枠を編集・保存できます`}
            </div>
          </div>
        </div>

        <div className="bg-white/70 backdrop-blur-xl border border-white/60 shadow-2xl rounded-3xl p-6 md:p-8 flex flex-col gap-6">
          
          {/* Pattern Tabs & Copy Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-indigo-100/50">
            <div className="flex flex-wrap gap-2">
              {patternTypes.map(pattern => (
                <button
                  key={pattern}
                  onClick={() => setActivePattern(pattern)}
                  className={`px-6 py-3 rounded-2xl font-bold text-lg transition-all cursor-pointer ${
                    activePattern === pattern 
                      ? 'bg-indigo-600 text-white shadow-md transform scale-105' 
                      : 'bg-white/60 text-slate-600 hover:bg-white border border-white/50 shadow-sm'
                  }`}
                >
                  {pattern}
                </button>
              ))}
            </div>

            {/* コピーボタン群 */}
            <div className="flex items-center flex-wrap gap-2 bg-indigo-50/70 p-1.5 rounded-2xl border border-indigo-100">
              <span className="text-xs font-bold text-indigo-900 ml-2 mr-1 flex items-center">
                <Copy className="w-3.5 h-3.5 mr-1 text-indigo-600" />
                他からコピー:
              </span>
              {patternTypes.filter(p => p !== activePattern).map(sourcePattern => (
                <button
                  key={sourcePattern}
                  onClick={() => handleCopyPattern(sourcePattern)}
                  className="px-3 py-1.5 bg-white hover:bg-indigo-600 text-indigo-700 hover:text-white text-xs font-bold rounded-xl border border-indigo-200 hover:border-indigo-600 shadow-xs transition-all flex items-center gap-1 cursor-pointer"
                  title={`「${sourcePattern}」の必要枠設定を「${activePattern}」にコピーします`}
                >
                  <span>📋</span>
                  <span>{sourcePattern}からコピー</span>
                </button>
              ))}
            </div>
          </div>

          {/* ドラッグ操作のヒントガイド */}
          <div className="bg-gradient-to-r from-blue-50 to-indigo-50 px-4 py-2.5 rounded-2xl border border-blue-100 flex items-center justify-between text-xs text-indigo-900 font-medium">
            <div className="flex items-center gap-3">
              <span className="font-bold bg-indigo-600 text-white px-2 py-0.5 rounded-md text-[10px]">直感操作</span>
              <span>👉 タイムライン上をドラッグして新規作成</span>
              <span>↔️ バーの端を引っ張って伸縮</span>
              <span>✋ バーを掴んで左右に移動</span>
              <span>🔢 ［+］［-］で人数変更</span>
            </div>
            <div className="text-[11px] text-slate-400">※変更後は「設定を保存」を押してください</div>
          </div>

          {/* Add Form */}
          <div className="bg-indigo-50/50 p-4 rounded-2xl border border-indigo-100 flex flex-wrap gap-4 items-end">
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1 ml-1">役割</label>
              <select value={newReq.role} onChange={e => setNewReq({...newReq, role: e.target.value})} className="bg-white rounded-xl px-4 py-2 border-0 shadow-sm outline-none focus:ring-2 focus:ring-indigo-400 font-bold text-slate-700">
                {roles.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1 ml-1">開始時間</label>
              <select value={newReq.startHour} onChange={e => setNewReq({...newReq, startHour: parseInt(e.target.value)})} className="bg-white rounded-xl px-4 py-2 border-0 shadow-sm outline-none focus:ring-2 focus:ring-indigo-400 font-bold text-slate-700">
                {hours.map(h => <option key={h} value={h}>{h.toString().padStart(2, '0')}:00</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1 ml-1">終了時間</label>
              <select value={newReq.endHour} onChange={e => setNewReq({...newReq, endHour: parseInt(e.target.value)})} className="bg-white rounded-xl px-4 py-2 border-0 shadow-sm outline-none focus:ring-2 focus:ring-indigo-400 font-bold text-slate-700">
                {hours.map(h => <option key={h} value={h}>{h.toString().padStart(2, '0')}:00</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1 ml-1">人数</label>
              <input type="number" min="1" value={newReq.count} onChange={e => setNewReq({...newReq, count: parseInt(e.target.value) || 1})} className="w-20 bg-white rounded-xl px-4 py-2 border-0 shadow-sm outline-none focus:ring-2 focus:ring-indigo-400 text-center font-bold text-slate-700" />
            </div>
            <button onClick={handleAdd} className="bg-indigo-600 text-white px-6 py-2 rounded-xl shadow hover:bg-indigo-700 transition flex items-center font-bold h-10 cursor-pointer">
              <Plus className="w-4 h-4 mr-1" />
              追加
            </button>
          </div>

          {/* Gantt Chart UI (Interactive Drag & Resize) */}
          <div className="overflow-x-auto pb-4">
            <div className="min-w-[850px]">
              {/* Header: Hours */}
              <div className="flex ml-28 border-b border-indigo-200 pb-2 mb-4">
                {hours.map(h => (
                  <div key={h} className="flex-1 text-center text-xs font-bold text-slate-400">
                    {h}
                  </div>
                ))}
              </div>

              {/* Roles Rows */}
              <div className="space-y-6">
                {roles.map(role => {
                  const roleReqs = currentReqs.filter(r => r.role === role);
                  const isRoleDragging = dragState && dragState.role === role;

                  return (
                    <div key={role} className="flex items-center relative h-14">
                      <div className="w-28 shrink-0 font-bold text-slate-700 pr-4 text-right truncate">
                        {role}
                      </div>
                      
                      <div 
                        id={`role-timeline-${role}`}
                        onMouseDown={(e) => {
                          if ((e.target as HTMLElement).closest('.req-bar')) return;
                          const containerEl = e.currentTarget;
                          const h = getHourFromEvent(e, containerEl);
                          setDragState({
                            type: 'create',
                            role: role,
                            originHour: h,
                            initialStartHour: h,
                            initialEndHour: h + 1,
                            startHour: h,
                            endHour: h + 1
                          });
                        }}
                        className="flex-1 flex relative h-full bg-slate-50/70 hover:bg-slate-100/60 rounded-xl border border-slate-200 shadow-inner cursor-crosshair transition-colors"
                        title="ドラッグして新規必要枠を作成"
                      >
                        {/* Grid lines */}
                        <div className="absolute inset-0 flex pointer-events-none">
                          {hours.map(h => (
                            <div key={h} className="flex-1 border-r border-slate-200/40 last:border-r-0 h-full"></div>
                          ))}
                        </div>

                        {/* ドラッグ新規作成中のプレビューバー */}
                        {isRoleDragging && dragState.type === 'create' && (
                          <div 
                            className="absolute top-1 bottom-1 bg-indigo-400/60 border-2 border-dashed border-indigo-600 rounded-lg flex items-center justify-center text-white text-xs font-black z-20 pointer-events-none animate-pulse"
                            style={{ 
                              left: `${(dragState.startHour / 24) * 100}%`, 
                              width: `${((dragState.endHour - dragState.startHour) / 24) * 100}%` 
                            }}
                          >
                            {dragState.startHour}:00 - {dragState.endHour}:00 (新規 1人)
                          </div>
                        )}

                        {/* 既存のバー */}
                        {roleReqs.map(req => {
                          const isThisDragging = isRoleDragging && dragState.reqId === req.id;
                          const displayStart = isThisDragging ? dragState.startHour : req.startHour;
                          const displayEnd = isThisDragging ? dragState.endHour : req.endHour;
                          const duration = displayEnd - displayStart;

                          const startPercent = (displayStart / 24) * 100;
                          const widthPercent = (duration / 24) * 100;

                          return (
                            <div 
                              key={req.id} 
                              className={`req-bar absolute top-1 bottom-1 bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-700 hover:to-indigo-600 text-white rounded-lg shadow-md flex items-center justify-center text-xs font-bold transition-shadow group overflow-visible z-10 ${isThisDragging ? 'opacity-90 ring-2 ring-indigo-400 shadow-xl cursor-grabbing' : 'cursor-grab'}`}
                              style={{ left: `${startPercent}%`, width: `${widthPercent}%` }}
                              onClick={() => {
                                setNewReq({
                                  role: req.role,
                                  startHour: req.startHour,
                                  endHour: req.endHour,
                                  count: req.count
                                });
                              }}
                              onMouseDown={(e) => {
                                if ((e.target as HTMLElement).closest('.resize-handle') || (e.target as HTMLElement).closest('.btn-action')) return;
                                const containerEl = document.getElementById(`role-timeline-${role}`);
                                if (!containerEl) return;
                                const h = getHourFromEvent(e, containerEl);
                                setDragState({
                                  type: 'move',
                                  role: role,
                                  reqId: req.id,
                                  originHour: h,
                                  initialStartHour: req.startHour,
                                  initialEndHour: req.endHour,
                                  startHour: req.startHour,
                                  endHour: req.endHour
                                });
                              }}
                            >
                              {/* 左端リサイズハンドル */}
                              <div 
                                className="resize-handle absolute left-0 top-0 bottom-0 w-2 hover:w-3 bg-indigo-900/30 hover:bg-indigo-300 rounded-l-lg cursor-ew-resize transition-all z-20 flex items-center justify-center"
                                title="ドラッグして開始時間を変更"
                                onMouseDown={(e) => {
                                  e.stopPropagation();
                                  setDragState({
                                    type: 'resize-start',
                                    role: role,
                                    reqId: req.id,
                                    originHour: req.startHour,
                                    initialStartHour: req.startHour,
                                    initialEndHour: req.endHour,
                                    startHour: req.startHour,
                                    endHour: req.endHour
                                  });
                                }}
                              >
                                <div className="w-0.5 h-2.5 bg-white/70 rounded-full"></div>
                              </div>

                              {/* 幅が狭い時（1〜2時間）のスマートコンパクト表示 */}
                              {duration <= 2 ? (
                                <div className="px-1 text-center pointer-events-none truncate">
                                  <span className="text-xs font-black drop-shadow-sm">{req.count}人</span>
                                </div>
                              ) : (
                                /* 幅が広い時（3時間以上）のフル表示 */
                                <div className="flex-1 flex items-center justify-between px-2 overflow-hidden pointer-events-auto">
                                  <span className="text-[10px] font-black text-indigo-100 whitespace-nowrap drop-shadow-sm mr-1">
                                    {displayStart}:00-{displayEnd}:00
                                  </span>

                                  {/* 人数クイックコントローラー */}
                                  <div className="flex items-center gap-1 bg-black/20 backdrop-blur-xs px-1 py-0.5 rounded-md border border-white/20">
                                    <button 
                                      onClick={(e) => { e.stopPropagation(); handleUpdateCount(req.id, -1); }}
                                      className="btn-action w-4 h-4 rounded bg-white/20 hover:bg-white/40 flex items-center justify-center text-[10px] font-black cursor-pointer"
                                      title="人数を減らす"
                                    >
                                      -
                                    </button>
                                    <span className="text-xs font-black min-w-[16px] text-center">{req.count}人</span>
                                    <button 
                                      onClick={(e) => { e.stopPropagation(); handleUpdateCount(req.id, 1); }}
                                      className="btn-action w-4 h-4 rounded bg-white/20 hover:bg-white/40 flex items-center justify-center text-[10px] font-black cursor-pointer"
                                      title="人数を増やす"
                                    >
                                      +
                                    </button>
                                  </div>

                                  <button 
                                    onClick={(e) => { e.stopPropagation(); handleRemove(req.id); }}
                                    className="btn-action p-1 hover:bg-rose-500 rounded text-white/80 hover:text-white transition cursor-pointer ml-1"
                                    title="この枠を削除"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              )}

                              {/* 右端リサイズハンドル */}
                              <div 
                                className="resize-handle absolute right-0 top-0 bottom-0 w-2 hover:w-3 bg-indigo-900/30 hover:bg-indigo-300 rounded-r-lg cursor-ew-resize transition-all z-20 flex items-center justify-center"
                                title="ドラッグして終了時間を伸縮"
                                onMouseDown={(e) => {
                                  e.stopPropagation();
                                  setDragState({
                                    type: 'resize-end',
                                    role: role,
                                    reqId: req.id,
                                    originHour: req.endHour,
                                    initialStartHour: req.startHour,
                                    initialEndHour: req.endHour,
                                    startHour: req.startHour,
                                    endHour: req.endHour
                                  });
                                }}
                              >
                                <div className="w-0.5 h-2.5 bg-white/70 rounded-full"></div>
                              </div>

                              {/* ホバー時に真上に表示されるスマート吹き出しフローティングツールバー（極小1時間枠でも確実に人数操作可能） */}
                              <div className="hidden group-hover:flex absolute bottom-full mb-1.5 left-1/2 -translate-x-1/2 bg-slate-900/95 text-white px-2.5 py-1.5 rounded-xl shadow-2xl items-center gap-2 z-30 pointer-events-auto border border-slate-700/80 backdrop-blur-md whitespace-nowrap animate-in fade-in zoom-in-95 duration-100">
                                <span className="text-[11px] font-bold text-slate-300">
                                  {displayStart}:00-{displayEnd}:00
                                </span>

                                <div className="flex items-center gap-1 bg-white/10 px-1.5 py-0.5 rounded-lg border border-white/10">
                                  <button 
                                    onClick={(e) => { e.stopPropagation(); handleUpdateCount(req.id, -1); }}
                                    className="btn-action w-5 h-5 rounded bg-white/20 hover:bg-indigo-500 flex items-center justify-center text-xs font-black cursor-pointer transition-colors"
                                    title="人数を減らす"
                                  >
                                    -
                                  </button>
                                  <span className="text-xs font-black text-amber-300 px-1 min-w-[24px] text-center">
                                    {req.count}人
                                  </span>
                                  <button 
                                    onClick={(e) => { e.stopPropagation(); handleUpdateCount(req.id, 1); }}
                                    className="btn-action w-5 h-5 rounded bg-white/20 hover:bg-indigo-500 flex items-center justify-center text-xs font-black cursor-pointer transition-colors"
                                    title="人数を増やす"
                                  >
                                    +
                                  </button>
                                </div>

                                <button 
                                  onClick={(e) => { e.stopPropagation(); handleRemove(req.id); }}
                                  className="btn-action p-1 hover:bg-rose-500 rounded text-slate-400 hover:text-white transition cursor-pointer"
                                  title="この枠を削除"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>

                                {/* 下向き矢印ポインター */}
                                <div className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-slate-900/95"></div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          
        </div>
      </div>

      {/* ❓ 使い方ガイドモーダル */}
      <HelpGuideModal 
        screenKey="shift_requirements" 
        isOpen={isHelpOpen} 
        onClose={() => setIsHelpOpen(false)} 
      />
    </div>
  );
};

export default ShiftRequirementSettings;
