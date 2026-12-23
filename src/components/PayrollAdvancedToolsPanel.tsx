import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from '../lib/supabase';
import {
  AlertTriangle, CheckCircle2, Download, Edit3, Loader2,
  Building2, FileSpreadsheet, TrendingUp, TrendingDown, X, ChevronDown, ChevronUp
} from 'lucide-react';
import type { CustomPayrollItem, ZenginCompanySettings } from '../lib/payrollEngine';
import {
  generateZenginFixedLength,
  generateZenginCsv,
  generateAccountingJournalCsv,
  analyzePayrollAnomalies,
  type AccountingSoftwareFormat,
  type ZenginTransferRow
} from '../lib/payrollExports';

interface PayrollAdvancedToolsPanelProps {
  tenantId: string | null;
  currentYearMonth: string; // YYYY-MM
  payslips: any[];
  profilesMap: Record<string, any>;
  customItems: CustomPayrollItem[];
  zenginSettings?: Partial<ZenginCompanySettings>;
  onSavedRefresh: () => Promise<void>;
}

function getPrevYearMonth(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  if (!y || !m) return ym;
  const prevM = m === 1 ? 12 : m - 1;
  const prevY = m === 1 ? y - 1 : y;
  return `${prevY}-${String(prevM).padStart(2, '0')}`;
}

function downloadBlob(filename: string, content: string, mime = 'text/csv;charset=utf-8;') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const PayrollAdvancedToolsPanel: React.FC<PayrollAdvancedToolsPanelProps> = ({
  tenantId,
  currentYearMonth,
  payslips,
  profilesMap,
  customItems,
  zenginSettings,
  onSavedRefresh
}) => {
  const [prevPayslips, setPrevPayslips] = useState<any[]>([]);
  const [showAnomaliesDetail, setShowAnomaliesDetail] = useState(false);
  const [journalFormat, setJournalFormat] = useState<AccountingSoftwareFormat>('mf');

  // ✏️ 給与一覧インライン一括微調整モーダル
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [bulkRows, setBulkRows] = useState<Record<string, {
    special_allowance: number;
    other_deductions: number;
    absence_days: number;
    resident_tax: number;
    custom_earnings: Record<string, number>;
    custom_deductions: Record<string, number>;
    dirty: boolean;
  }>>({});
  const [isSavingBulk, setIsSavingBulk] = useState(false);

  // 前月給与明細を取得して前月比較・異常値検知を実行
  useEffect(() => {
    if (!tenantId || !currentYearMonth) return;
    const prevYm = getPrevYearMonth(currentYearMonth);
    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase
          .from('payslips')
          .select('user_id, total_earnings, total_deductions, net_salary, resident_tax, income_tax')
          .eq('tenant_id', tenantId)
          .eq('year_month', prevYm);
        if (!cancelled) setPrevPayslips(data || []);
      } catch (e) {
        console.warn('prev payslips fetch warning:', e);
      }
    })();
    return () => { cancelled = true; };
  }, [tenantId, currentYearMonth, payslips.length]);

  const { anomalies } = useMemo(
    () => analyzePayrollAnomalies(payslips, prevPayslips, profilesMap),
    [payslips, prevPayslips, profilesMap]
  );

  const errorCount = anomalies.filter(a => a.severity === 'error').length;
  const warningCount = anomalies.filter(a => a.severity === 'warning').length;

  const curTotalNet = useMemo(() => payslips.reduce((s, p) => s + Number(p.net_salary || 0), 0), [payslips]);
  const prevTotalNet = useMemo(() => prevPayslips.reduce((s, p) => s + Number(p.net_salary || 0), 0), [prevPayslips]);
  const netDiff = curTotalNet - prevTotalNet;

  // 🏦 全銀（FB）出力用行データ構築
  const buildZenginRows = (): ZenginTransferRow[] => {
    return payslips.map(p => {
      const prof = profilesMap[p.user_id] || {};
      return {
        employeeCode: prof.employee_code || String(p.user_id || '').slice(0, 8),
        employeeName: p.user_name || '従業員',
        bankCode: prof.bank_code || '',
        bankName: prof.bank_name || '',
        branchCode: prof.branch_code || '',
        branchName: prof.branch_name || '',
        accountType: prof.account_type || 'ordinary',
        accountNumber: prof.account_number || '',
        accountHolder: prof.account_holder || p.user_name || '',
        amount: Number(p.net_salary || 0)
      };
    });
  };

  const handleExportZenginTxt = () => {
    if (payslips.length === 0) return alert('出力対象の給与データがありません。');
    const paymentDate = payslips[0]?.payment_date || `${currentYearMonth}-25`;
    const content = generateZenginFixedLength(zenginSettings || {}, paymentDate, buildZenginRows());
    downloadBlob(`全銀FB給与振込_${currentYearMonth}.txt`, content, 'text/plain;charset=utf-8;');
  };

  const handleExportZenginCsv = () => {
    if (payslips.length === 0) return alert('出力対象の給与データがありません。');
    const content = generateZenginCsv(buildZenginRows());
    downloadBlob(`全銀CSV給与振込_${currentYearMonth}.csv`, content);
  };

  const handleExportJournalCsv = () => {
    if (payslips.length === 0) return alert('出力対象の給与データがありません。');
    const totalEarnings = payslips.reduce((s, p) => s + Number(p.total_earnings || 0), 0);
    const totalCommuting = payslips.reduce((s, p) => s + Number(p.commuting_allowance || 0), 0);
    const totalHealthAndNursing = payslips.reduce((s, p) => s + Number(p.health_insurance || 0) + Number(p.nursing_insurance || 0), 0);
    const totalPension = payslips.reduce((s, p) => s + Number(p.pension_insurance || 0), 0);
    const totalEmployment = payslips.reduce((s, p) => s + Number(p.employment_insurance || 0), 0);
    const totalIncomeTax = payslips.reduce((s, p) => s + Number(p.income_tax || 0), 0);
    const totalResidentTax = payslips.reduce((s, p) => s + Number(p.resident_tax || 0), 0);
    const totalOtherDeductions = payslips.reduce((s, p) => s + Number(p.other_deductions || 0), 0);
    const totalNetPay = payslips.reduce((s, p) => s + Number(p.net_salary || 0), 0);

    const content = generateAccountingJournalCsv(journalFormat, {
      yearMonth: currentYearMonth,
      paymentDate: payslips[0]?.payment_date || `${currentYearMonth}-25`,
      totalSalaryTaxable: Math.max(0, totalEarnings - totalCommuting),
      totalCommuting,
      totalHealthAndNursing,
      totalPension,
      totalEmployment,
      totalIncomeTax,
      totalResidentTax,
      totalOtherDeductions,
      totalNetPay
    });
    const labelMap: Record<AccountingSoftwareFormat, string> = {
      mf: 'マネーフォワード',
      freee: 'freee会計',
      yayoi: '弥生会計'
    };
    downloadBlob(`給与仕訳_${labelMap[journalFormat]}_${currentYearMonth}.csv`, content);
  };

  // ✏️ インライン一括微調整モーダルを開く
  const handleOpenBulkModal = () => {
    const drafts: typeof bulkRows = {};
    payslips.forEach(p => {
      drafts[p.user_id] = {
        special_allowance: Number(p.special_allowance || 0),
        other_deductions: Number(p.other_deductions || 0),
        absence_days: Number(p.absence_days || 0),
        resident_tax: Number(p.resident_tax || 0),
        custom_earnings: { ...(p.custom_earnings || {}) },
        custom_deductions: { ...(p.custom_deductions || {}) },
        dirty: false
      };
    });
    setBulkRows(drafts);
    setIsBulkModalOpen(true);
  };

  const updateBulkRow = (userId: string, patch: Partial<typeof bulkRows[string]>) => {
    setBulkRows(prev => ({
      ...prev,
      [userId]: { ...prev[userId], ...patch, dirty: true }
    }));
  };

  const handleSaveBulkAdjustments = async () => {
    if (!tenantId) return;
    const dirtyUsers = Object.entries(bulkRows).filter(([, v]) => v.dirty);
    if (dirtyUsers.length === 0) {
      setIsBulkModalOpen(false);
      return;
    }

    setIsSavingBulk(true);
    try {
      for (const [userId, draft] of dirtyUsers) {
        const orig = payslips.find(p => p.user_id === userId);
        if (!orig) continue;

        const customEarnSum = Object.values(draft.custom_earnings || {}).reduce((s, v) => s + (Number(v) || 0), 0);
        const origCustomEarnSum = Object.values(orig.custom_earnings || {}).reduce((s: number, v: any) => s + (Number(v) || 0), 0);
        const customDedSum = Object.values(draft.custom_deductions || {}).reduce((s, v) => s + (Number(v) || 0), 0);
        const origCustomDedSum = Object.values(orig.custom_deductions || {}).reduce((s: number, v: any) => s + (Number(v) || 0), 0);

        const diffSpecial = draft.special_allowance - Number(orig.special_allowance || 0);
        const diffOtherDed = draft.other_deductions - Number(orig.other_deductions || 0);
        const diffResTax = draft.resident_tax - Number(orig.resident_tax || 0);
        const diffCustomEarn = customEarnSum - origCustomEarnSum;
        const diffCustomDed = customDedSum - origCustomDedSum;

        const newTotalEarnings = Math.max(0, Number(orig.total_earnings || 0) + diffSpecial + diffCustomEarn);
        const newTotalDeductions = Math.max(0, Number(orig.total_deductions || 0) + diffOtherDed + diffResTax + diffCustomDed);
        const newNetSalary = Math.max(0, newTotalEarnings - newTotalDeductions);

        const basePayload: any = {
          special_allowance: draft.special_allowance,
          other_deductions: draft.other_deductions + customDedSum,
          absence_days: draft.absence_days,
          resident_tax: draft.resident_tax,
          total_earnings: newTotalEarnings,
          total_deductions: newTotalDeductions,
          net_salary: newNetSalary,
          updated_at: new Date().toISOString()
        };
        const extendedPayload = {
          ...basePayload,
          custom_earnings: draft.custom_earnings,
          custom_deductions: draft.custom_deductions
        };

        if (orig.id && !String(orig.id).startsWith('draft_')) {
          const { error } = await supabase
            .from('payslips')
            .update(extendedPayload)
            .eq('id', orig.id)
            .eq('tenant_id', tenantId);
          if (error) {
            // 新カラム未適用環境への安全フォールバック
            const { error: fbErr } = await supabase
              .from('payslips')
              .update(basePayload)
              .eq('id', orig.id)
              .eq('tenant_id', tenantId);
            if (fbErr) throw fbErr;
          }
        } else {
          const upsertPayload = {
            tenant_id: tenantId,
            user_id: userId,
            year_month: currentYearMonth,
            payment_date: orig.payment_date || `${currentYearMonth}-25`,
            status: orig.status || 'draft',
            base_salary: Number(orig.base_salary || 0),
            ...extendedPayload
          };
          const { error } = await supabase.from('payslips').upsert(upsertPayload, { onConflict: 'tenant_id,user_id,year_month' });
          if (error) {
            const { custom_earnings: _ce, custom_deductions: _cd, ...safeUpsert } = upsertPayload;
            const { error: fbErr } = await supabase.from('payslips').upsert(safeUpsert, { onConflict: 'tenant_id,user_id,year_month' });
            if (fbErr) throw fbErr;
          }
        }
      }

      setIsBulkModalOpen(false);
      await onSavedRefresh();
      alert(`💾 ${dirtyUsers.length}名分の給与微調整を一括保存しました！`);
    } catch (err: any) {
      console.error('Bulk payslip save error:', err);
      alert('一括保存に失敗しました: ' + (err?.message || '不明なエラー'));
    } finally {
      setIsSavingBulk(false);
    }
  };

  if (payslips.length === 0) return null;

  return (
    <div className="space-y-3 mb-5 print:hidden">
      {/* 1. 前月比較 ＆ 異常値自動チェック ＆ 経理10秒出力 統合バー */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {/* 左：前月比較＆異常値ステータス */}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowAnomaliesDetail(prev => !prev)}
            className={`px-3 py-1.5 rounded-xl font-black text-xs flex items-center gap-1.5 border transition cursor-pointer whitespace-nowrap ${
              errorCount > 0
                ? 'bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100'
                : warningCount > 0
                ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
            }`}
          >
            {errorCount > 0 || warningCount > 0 ? (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>
              {errorCount > 0 || warningCount > 0
                ? `確定前チェック: 要確認 ${errorCount + warningCount}件`
                : '確定前チェック: 異常なし'}
            </span>
            {anomalies.length > 0 && (showAnomaliesDetail ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}
          </button>

          {prevTotalNet > 0 && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 whitespace-nowrap">
              {netDiff >= 0 ? (
                <TrendingUp className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5 text-rose-600 shrink-0" />
              )}
              <span>手取り前月比:</span>
              <span className={netDiff >= 0 ? 'text-emerald-700 font-black' : 'text-rose-700 font-black'}>
                {netDiff >= 0 ? '+' : ''}¥{netDiff.toLocaleString()}
              </span>
            </div>
          )}
        </div>

        {/* 右：一括微調整 ＆ 全銀FB ＆ 会計仕訳CSV */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleOpenBulkModal}
            className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs rounded-xl shadow-2xs transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Edit3 className="w-3.5 h-3.5 shrink-0" />
            <span>給与を一括微調整</span>
          </button>

          <button
            type="button"
            onClick={handleExportZenginTxt}
            className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs rounded-xl shadow-2xs transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            title="メガバンク・地銀ネットバンキング対応の120バイト全銀固定長ファイルを出力"
          >
            <Building2 className="w-3.5 h-3.5 shrink-0" />
            <span>全銀FB(.txt)</span>
          </button>

          <button
            type="button"
            onClick={handleExportZenginCsv}
            className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 font-bold text-xs rounded-xl transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            title="住信SBI・GMOあおぞら・楽天銀行等のネットバンク一括振込用CSVを出力"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>全銀CSV</span>
          </button>

          <div className="flex items-center bg-emerald-50 border border-emerald-200 rounded-xl p-0.5">
            <select
              value={journalFormat}
              onChange={e => setJournalFormat(e.target.value as AccountingSoftwareFormat)}
              className="bg-transparent text-emerald-900 font-bold text-xs px-2 py-1 focus:outline-none cursor-pointer"
            >
              <option value="mf">マネーフォワード仕訳</option>
              <option value="freee">freee会計仕訳</option>
              <option value="yayoi">弥生会計仕訳</option>
            </select>
            <button
              type="button"
              onClick={handleExportJournalCsv}
              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-lg transition flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span>仕訳CSV</span>
            </button>
          </div>
        </div>
      </div>

      {/* 異常値・前月比較 詳細ドロワー */}
      {showAnomaliesDetail && anomalies.length > 0 && (
        <div className="bg-amber-50/60 border border-amber-200 rounded-2xl p-4 space-y-2 text-xs">
          <div className="font-black text-amber-950 flex items-center justify-between">
            <span>🔍 確定前 異常値・前月変動チェック一覧（{anomalies.length}件）</span>
            <button type="button" onClick={() => setShowAnomaliesDetail(false)} className="text-slate-500 hover:text-slate-800 cursor-pointer">
              閉じる ✕
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {anomalies.map((item, idx) => (
              <div
                key={`${item.userId}-${idx}`}
                className={`p-2.5 rounded-xl border bg-white flex items-start gap-2 ${
                  item.severity === 'error'
                    ? 'border-rose-300'
                    : item.severity === 'warning'
                    ? 'border-amber-300'
                    : 'border-blue-200'
                }`}
              >
                <span className={`text-[10px] font-black px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 ${
                  item.severity === 'error'
                    ? 'bg-rose-100 text-rose-700'
                    : item.severity === 'warning'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-blue-100 text-blue-700'
                }`}>
                  {item.severity === 'error' ? '要修正' : item.severity === 'warning' ? '要確認' : '日割り'}
                </span>
                <div className="min-w-0">
                  <div className="font-black text-slate-800">
                    {item.userName}：<span className="text-slate-700">{item.title}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{item.detail}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ✏️ 給与一覧 インライン一括微調整モーダル */}
      {isBulkModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-6xl max-h-[88vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <h3 className="font-black text-base flex items-center gap-2">
                  <Edit3 className="w-4 h-4 text-indigo-400" />
                  <span>{currentYearMonth}度 給与一覧 インライン一括微調整</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  特別手当・その他控除・欠勤日数・住民税・カスタム項目を一覧表のまま全員分まとめて編集できます。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsBulkModalOpen(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-auto p-4">
              <table className="w-full text-left border-collapse text-xs min-w-[900px]">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-200 font-black text-slate-600">
                    <th className="p-2.5 whitespace-nowrap">従業員名</th>
                    <th className="p-2.5 text-right whitespace-nowrap">基本給</th>
                    <th className="p-2.5 text-right whitespace-nowrap">特別手当(円)</th>
                    <th className="p-2.5 text-right whitespace-nowrap">その他控除(円)</th>
                    <th className="p-2.5 text-right whitespace-nowrap">住民税(円)</th>
                    <th className="p-2.5 text-center whitespace-nowrap">欠勤(日)</th>
                    {customItems.slice(0, 4).map(ci => (
                      <th key={ci.id} className="p-2.5 text-right whitespace-nowrap">
                        {ci.kind === 'earning' ? '＋' : '－'}{ci.name}
                      </th>
                    ))}
                    <th className="p-2.5 text-right whitespace-nowrap">差引手取り(見込)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payslips.map(p => {
                    const d = bulkRows[p.user_id];
                    if (!d) return null;
                    const customEarnSum = Object.values(d.custom_earnings || {}).reduce((s, v) => s + (Number(v) || 0), 0);
                    const origCustomEarnSum = Object.values(p.custom_earnings || {}).reduce((s: number, v: any) => s + (Number(v) || 0), 0);
                    const customDedSum = Object.values(d.custom_deductions || {}).reduce((s, v) => s + (Number(v) || 0), 0);
                    const origCustomDedSum = Object.values(p.custom_deductions || {}).reduce((s: number, v: any) => s + (Number(v) || 0), 0);

                    const previewNet = Math.max(
                      0,
                      Number(p.net_salary || 0) +
                        (d.special_allowance - Number(p.special_allowance || 0)) +
                        (customEarnSum - origCustomEarnSum) -
                        (d.other_deductions - Number(p.other_deductions || 0)) -
                        (d.resident_tax - Number(p.resident_tax || 0)) -
                        (customDedSum - origCustomDedSum)
                    );

                    return (
                      <tr key={p.user_id} className={d.dirty ? 'bg-indigo-50/60' : 'hover:bg-slate-50'}>
                        <td className="p-2.5 font-bold text-slate-800 whitespace-nowrap">
                          {p.user_name}
                          {d.dirty && (
                            <span className="ml-1.5 text-[9px] font-black bg-indigo-600 text-white px-1.5 py-0.2 rounded-full">変更</span>
                          )}
                        </td>
                        <td className="p-2.5 text-right font-mono text-slate-600 whitespace-nowrap">
                          ¥{Number(p.base_salary || 0).toLocaleString()}
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            value={d.special_allowance}
                            onChange={e => updateBulkRow(p.user_id, { special_allowance: parseInt(e.target.value, 10) || 0 })}
                            className="w-24 ml-auto block bg-white border border-slate-300 rounded-lg px-2 py-1 text-right font-mono font-bold"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            value={d.other_deductions}
                            onChange={e => updateBulkRow(p.user_id, { other_deductions: parseInt(e.target.value, 10) || 0 })}
                            className="w-24 ml-auto block bg-white border border-slate-300 rounded-lg px-2 py-1 text-right font-mono font-bold"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            value={d.resident_tax}
                            onChange={e => updateBulkRow(p.user_id, { resident_tax: parseInt(e.target.value, 10) || 0 })}
                            className="w-24 ml-auto block bg-white border border-slate-300 rounded-lg px-2 py-1 text-right font-mono font-bold"
                          />
                        </td>
                        <td className="p-2 text-center">
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            value={d.absence_days}
                            onChange={e => updateBulkRow(p.user_id, { absence_days: parseFloat(e.target.value) || 0 })}
                            className="w-16 mx-auto block bg-white border border-slate-300 rounded-lg px-2 py-1 text-center font-bold"
                          />
                        </td>
                        {customItems.slice(0, 4).map(ci => {
                          const mapKey = ci.kind === 'earning' ? 'custom_earnings' : 'custom_deductions';
                          const val = Number(d[mapKey]?.[ci.id] ?? ci.default_amount ?? 0);
                          return (
                            <td key={ci.id} className="p-2">
                              <input
                                type="number"
                                value={val}
                                onChange={e => {
                                  const nv = parseInt(e.target.value, 10) || 0;
                                  updateBulkRow(p.user_id, {
                                    [mapKey]: { ...(d[mapKey] || {}), [ci.id]: nv }
                                  });
                                }}
                                className="w-24 ml-auto block bg-white border border-slate-300 rounded-lg px-2 py-1 text-right font-mono font-bold"
                              />
                            </td>
                          );
                        })}
                        <td className="p-2.5 text-right font-mono font-black text-emerald-700 whitespace-nowrap">
                          ¥{previewNet.toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500">
                変更済み: {Object.values(bulkRows).filter(r => r.dirty).length} 名
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsBulkModalOpen(false)}
                  disabled={isSavingBulk}
                  className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-bold text-xs rounded-xl cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={handleSaveBulkAdjustments}
                  disabled={isSavingBulk}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white font-black text-xs rounded-xl shadow-md flex items-center gap-1.5 cursor-pointer"
                >
                  {isSavingBulk && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>💾 変更を一括保存する</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
