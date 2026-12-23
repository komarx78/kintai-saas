import React, { useMemo } from 'react';
import { X, Printer, Download, FileSpreadsheet, ShieldCheck, Calculator } from 'lucide-react';
import {
  buildWithholdingTaxSummary,
  calculateSanteiKisoReport
} from '../lib/payrollExports';

export type ExtraStatutoryDocType = 'monthly_summary' | 'withholding_tax_payment' | 'santei_kiso';

interface PayrollStatutoryExtraModalProps {
  docType: ExtraStatutoryDocType;
  year: number;
  month: number;
  companyName: string;
  users: any[];
  allPayslips: any[];
  allBonuses: any[];
  profilesMap: Record<string, any>;
  onClose: () => void;
}

function downloadCsvFile(filename: string, headers: string[], rows: (string | number)[][]) {
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const content = '\uFEFF' + [headers.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))].join('\r\n');
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const PayrollStatutoryExtraModal: React.FC<PayrollStatutoryExtraModalProps> = ({
  docType,
  year,
  month,
  companyName,
  users,
  allPayslips,
  allBonuses,
  profilesMap,
  onClose
}) => {
  const ym = `${year}-${String(month).padStart(2, '0')}`;

  // 1. 月次 支給控除一覧表（通常給与）
  const monthlySlips = useMemo(() => {
    return allPayslips
      .filter(p => p.year_month === ym)
      .map(p => {
        const u = users.find(x => x.id === p.user_id);
        return {
          ...p,
          user_name: p.user_name || u?.name || '従業員',
          department: u?.department || '-'
        };
      });
  }, [allPayslips, users, ym]);

  // 2. 源泉所得税 納付書集計
  const withholdingSummary = useMemo(
    () => buildWithholdingTaxSummary(year, allPayslips, allBonuses),
    [year, allPayslips, allBonuses]
  );

  // 3. 算定基礎届（4・5・6月 3ヶ月平均）
  const santeiRows = useMemo(
    () => calculateSanteiKisoReport(year, users, allPayslips, profilesMap),
    [year, users, allPayslips, profilesMap]
  );

  const titleMap: Record<ExtraStatutoryDocType, string> = {
    monthly_summary: `${year}年${month}月度 月次 支給控除一覧表（社長決裁・経理控用）`,
    withholding_tax_payment: `${year}年分 源泉所得税 納付書集計表（毎月10日 / 納期特例対応）`,
    santei_kiso: `${year}年 算定基礎届（定時決定・4〜6月 報酬月額自動集計）`
  };

  const handleExportCsv = () => {
    if (docType === 'monthly_summary') {
      const headers = ['氏名', '部署', '給与形態', '出勤日数', '実労働時間(h)', '残業時間(h)', '基本給', '残業・有休・諸手当', '通勤手当', '総支給額', '健康・介護保険', '厚生年金', '雇用保険', '源泉所得税', '住民税', 'その他控除', '控除合計', '差引支給額'];
      const rows = monthlySlips.map(s => {
        const st = profilesMap[s.user_id]?.salary_type || s.salary_type || 'monthly';
        const stLabel = st === 'hourly' ? '時給' : st === 'daily' ? '日給' : '月給';
        const allowances = Math.max(0, Number(s.total_earnings || 0) - Number(s.base_salary || 0) - Number(s.commuting_allowance || 0));
        return [
          s.user_name,
          s.department,
          stLabel,
          Number(s.work_days || 0),
          Number(s.actual_hours || 0),
          Number(s.overtime_hours || 0),
          Number(s.base_salary || 0),
          allowances,
          Number(s.commuting_allowance || 0),
          Number(s.total_earnings || 0),
          Number(s.health_insurance || 0) + Number(s.nursing_insurance || 0),
          Number(s.pension_insurance || 0),
          Number(s.employment_insurance || 0),
          Number(s.income_tax || 0),
          Number(s.resident_tax || 0),
          Number(s.other_deductions || 0),
          Number(s.total_deductions || 0),
          Number(s.net_salary || 0)
        ];
      });
      downloadCsvFile(`月次支給控除一覧表_${ym}.csv`, headers, rows);
    } else if (docType === 'withholding_tax_payment') {
      const headers = ['支給月', '延べ人員', '課税支給総額(円)', '源泉徴収税額(円)'];
      const rows = withholdingSummary.monthlyRows.map(r => [
        `${r.monthNum}月`,
        r.headcount,
        r.totalTaxableEarnings,
        r.totalIncomeTax
      ]);
      rows.push(['上期(1-6月・7/10納付)', withholdingSummary.firstHalf.headcount, withholdingSummary.firstHalf.totalEarnings, withholdingSummary.firstHalf.totalTax]);
      rows.push(['下期(7-12月・翌1/20納付)', withholdingSummary.secondHalf.headcount, withholdingSummary.secondHalf.totalEarnings, withholdingSummary.secondHalf.totalTax]);
      downloadCsvFile(`源泉所得税納付書集計_${year}年.csv`, headers, rows);
    } else {
      const headers = ['氏名', '部署', '4月基礎日数', '4月報酬', '5月基礎日数', '5月報酬', '6月基礎日数', '6月報酬', '有効月数', '平均報酬月額', '現行標準報酬', '改定推奨標準報酬', '備考'];
      const rows = santeiRows.map(r => [
        r.userName, r.department,
        r.aprilDays, r.aprilAmount,
        r.mayDays, r.mayAmount,
        r.juneDays, r.juneAmount,
        r.validMonthsCount, r.averageRemuneration,
        r.currentHealthStd, r.recommendedStd,
        r.note
      ]);
      downloadCsvFile(`算定基礎届集計_${year}年.csv`, headers, rows);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs z-50 flex items-center justify-center p-4 print:static print:bg-white print:p-0">
      <div className="bg-white rounded-3xl w-full max-w-6xl max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden print:max-h-none print:shadow-none print:border-0 print:rounded-none">
        {/* ヘッダー */}
        <div className="px-6 py-4 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="flex items-center gap-2.5">
            {docType === 'monthly_summary' && <FileSpreadsheet className="w-5 h-5 text-emerald-400" />}
            {docType === 'withholding_tax_payment' && <Calculator className="w-5 h-5 text-violet-400" />}
            {docType === 'santei_kiso' && <ShieldCheck className="w-5 h-5 text-indigo-400" />}
            <div>
              <h3 className="font-black text-base">{titleMap[docType]}</h3>
              <p className="text-xs text-slate-400">{companyName}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV出力</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>A4印刷 / PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-white rounded-xl cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* コンテンツ本体 */}
        <div className="flex-1 overflow-auto p-6 space-y-5 print:overflow-visible print:p-2">
          <div className="hidden print:block border-b-2 border-slate-800 pb-2 mb-4">
            <h2 className="text-lg font-black text-slate-900">{titleMap[docType]}</h2>
            <p className="text-xs text-slate-600">事業所名：{companyName}</p>
          </div>

          {/* 1. 月次 支給控除一覧表 */}
          {docType === 'monthly_summary' && (
            <>
              {monthlySlips.length === 0 ? (
                <div className="py-12 text-center text-slate-400 text-sm font-bold">
                  {ym}度の確定・試算済み給与データがありません。
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse border border-slate-300">
                    <thead>
                      <tr className="bg-slate-100 text-slate-700 font-black">
                        <th className="border border-slate-300 p-2 text-left whitespace-nowrap">氏名</th>
                        <th className="border border-slate-300 p-2 text-center whitespace-nowrap">形態</th>
                        <th className="border border-slate-300 p-2 text-right whitespace-nowrap">出勤 / 時間</th>
                        <th className="border border-slate-300 p-2 text-right whitespace-nowrap">基本給</th>
                        <th className="border border-slate-300 p-2 text-right whitespace-nowrap">残業・諸手当</th>
                        <th className="border border-slate-300 p-2 text-right whitespace-nowrap">通勤手当</th>
                        <th className="border border-slate-300 p-2 text-right bg-blue-50 whitespace-nowrap">総支給額</th>
                        <th className="border border-slate-300 p-2 text-right whitespace-nowrap">社保合計</th>
                        <th className="border border-slate-300 p-2 text-right whitespace-nowrap">源泉所得税</th>
                        <th className="border border-slate-300 p-2 text-right whitespace-nowrap">住民税</th>
                        <th className="border border-slate-300 p-2 text-right bg-rose-50 whitespace-nowrap">控除合計</th>
                        <th className="border border-slate-300 p-2 text-right bg-emerald-50 whitespace-nowrap">差引支給額</th>
                      </tr>
                    </thead>
                    <tbody>
                      {monthlySlips.map(s => {
                        const social = Number(s.health_insurance || 0) + Number(s.nursing_insurance || 0) + Number(s.pension_insurance || 0) + Number(s.employment_insurance || 0);
                        const allowances = Math.max(0, Number(s.total_earnings || 0) - Number(s.base_salary || 0) - Number(s.commuting_allowance || 0));
                        const st = profilesMap[s.user_id]?.salary_type || s.salary_type || 'monthly';
                        const stLabel = st === 'hourly' ? '時給' : st === 'daily' ? '日給' : '月給';
                        return (
                          <tr key={s.user_id} className="hover:bg-slate-50">
                            <td className="border border-slate-300 p-2 font-bold text-slate-800 whitespace-nowrap">{s.user_name}</td>
                            <td className="border border-slate-300 p-2 text-center font-bold text-slate-600 whitespace-nowrap">{stLabel}</td>
                            <td className="border border-slate-300 p-2 text-right font-mono whitespace-nowrap">
                              {Number(s.work_days || 0)}日{Number(s.actual_hours || 0) > 0 || st === 'hourly' ? ` / ${Number(s.actual_hours || 0)}h` : ''}
                            </td>
                            <td className="border border-slate-300 p-2 text-right font-mono">¥{Number(s.base_salary || 0).toLocaleString()}</td>
                            <td className="border border-slate-300 p-2 text-right font-mono">¥{allowances.toLocaleString()}</td>
                            <td className="border border-slate-300 p-2 text-right font-mono">¥{Number(s.commuting_allowance || 0).toLocaleString()}</td>
                            <td className="border border-slate-300 p-2 text-right font-mono font-bold bg-blue-50/40">¥{Number(s.total_earnings || 0).toLocaleString()}</td>
                            <td className="border border-slate-300 p-2 text-right font-mono">¥{social.toLocaleString()}</td>
                            <td className="border border-slate-300 p-2 text-right font-mono">¥{Number(s.income_tax || 0).toLocaleString()}</td>
                            <td className="border border-slate-300 p-2 text-right font-mono">¥{Number(s.resident_tax || 0).toLocaleString()}</td>
                            <td className="border border-slate-300 p-2 text-right font-mono font-bold bg-rose-50/40">¥{Number(s.total_deductions || 0).toLocaleString()}</td>
                            <td className="border border-slate-300 p-2 text-right font-mono font-black text-emerald-800 bg-emerald-50/40">¥{Number(s.net_salary || 0).toLocaleString()}</td>
                          </tr>
                        );
                      })}
                      <tr className="bg-slate-900 text-white font-black">
                        <td className="border border-slate-700 p-2 whitespace-nowrap" colSpan={2}>全社合計（{monthlySlips.length}名）</td>
                        <td className="border border-slate-700 p-2 text-right font-mono whitespace-nowrap">
                          {monthlySlips.reduce((a, s) => a + Number(s.work_days || 0), 0)}日 / {Number(monthlySlips.reduce((a, s) => a + Number(s.actual_hours || 0), 0).toFixed(1))}h
                        </td>
                        <td className="border border-slate-700 p-2 text-right font-mono">¥{monthlySlips.reduce((a, s) => a + Number(s.base_salary || 0), 0).toLocaleString()}</td>
                        <td className="border border-slate-700 p-2 text-right font-mono">¥{monthlySlips.reduce((a, s) => a + Math.max(0, Number(s.total_earnings || 0) - Number(s.base_salary || 0) - Number(s.commuting_allowance || 0)), 0).toLocaleString()}</td>
                        <td className="border border-slate-700 p-2 text-right font-mono">¥{monthlySlips.reduce((a, s) => a + Number(s.commuting_allowance || 0), 0).toLocaleString()}</td>
                        <td className="border border-slate-700 p-2 text-right font-mono">¥{monthlySlips.reduce((a, s) => a + Number(s.total_earnings || 0), 0).toLocaleString()}</td>
                        <td className="border border-slate-700 p-2 text-right font-mono">¥{monthlySlips.reduce((a, s) => a + Number(s.health_insurance || 0) + Number(s.nursing_insurance || 0) + Number(s.pension_insurance || 0) + Number(s.employment_insurance || 0), 0).toLocaleString()}</td>
                        <td className="border border-slate-700 p-2 text-right font-mono">¥{monthlySlips.reduce((a, s) => a + Number(s.income_tax || 0), 0).toLocaleString()}</td>
                        <td className="border border-slate-700 p-2 text-right font-mono">¥{monthlySlips.reduce((a, s) => a + Number(s.resident_tax || 0), 0).toLocaleString()}</td>
                        <td className="border border-slate-700 p-2 text-right font-mono">¥{monthlySlips.reduce((a, s) => a + Number(s.total_deductions || 0), 0).toLocaleString()}</td>
                        <td className="border border-slate-700 p-2 text-right font-mono text-emerald-300">¥{monthlySlips.reduce((a, s) => a + Number(s.net_salary || 0), 0).toLocaleString()}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {/* 2. 源泉所得税 納付書集計表 */}
          {docType === 'withholding_tax_payment' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="bg-violet-50 border border-violet-200 rounded-2xl p-4">
                  <div className="text-xs font-black text-violet-900">📅 納期特例 上期（1月〜6月分 ➔ 7月10日納付期限）</div>
                  <div className="mt-2 flex items-baseline justify-between">
                    <span className="text-xs text-slate-600 font-bold">延べ人員: {withholdingSummary.firstHalf.headcount}名 / 支給額: ¥{withholdingSummary.firstHalf.totalEarnings.toLocaleString()}</span>
                    <span className="text-xl font-black text-violet-800 font-mono">納付税額 ¥{withholdingSummary.firstHalf.totalTax.toLocaleString()}</span>
                  </div>
                </div>
                <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-4">
                  <div className="text-xs font-black text-indigo-900">📅 納期特例 下期（7月〜12月分 ➔ 翌年1月20日納付期限）</div>
                  <div className="mt-2 flex items-baseline justify-between">
                    <span className="text-xs text-slate-600 font-bold">延べ人員: {withholdingSummary.secondHalf.headcount}名 / 支給額: ¥{withholdingSummary.secondHalf.totalEarnings.toLocaleString()}</span>
                    <span className="text-xl font-black text-indigo-800 font-mono">納付税額 ¥{withholdingSummary.secondHalf.totalTax.toLocaleString()}</span>
                  </div>
                </div>
              </div>

              <table className="w-full text-xs border-collapse border border-slate-300">
                <thead>
                  <tr className="bg-slate-100 font-black text-slate-700">
                    <th className="border border-slate-300 p-2 text-left">支給月（翌月10日納付）</th>
                    <th className="border border-slate-300 p-2 text-right">延べ人員</th>
                    <th className="border border-slate-300 p-2 text-right">課税支給総額（給与＋賞与）</th>
                    <th className="border border-slate-300 p-2 text-right bg-violet-50">源泉徴収税額（納付額）</th>
                  </tr>
                </thead>
                <tbody>
                  {withholdingSummary.monthlyRows.map(r => (
                    <tr key={r.yearMonth} className="hover:bg-slate-50">
                      <td className="border border-slate-300 p-2 font-bold">{year}年 {r.monthNum}月分</td>
                      <td className="border border-slate-300 p-2 text-right font-mono">{r.headcount}名</td>
                      <td className="border border-slate-300 p-2 text-right font-mono">¥{r.totalTaxableEarnings.toLocaleString()}</td>
                      <td className="border border-slate-300 p-2 text-right font-mono font-black text-violet-800 bg-violet-50/40">¥{r.totalIncomeTax.toLocaleString()}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-900 text-white font-black">
                    <td className="border border-slate-700 p-2">年間合計</td>
                    <td className="border border-slate-700 p-2 text-right font-mono">{withholdingSummary.annualTotal.headcount}名</td>
                    <td className="border border-slate-700 p-2 text-right font-mono">¥{withholdingSummary.annualTotal.totalEarnings.toLocaleString()}</td>
                    <td className="border border-slate-700 p-2 text-right font-mono text-violet-300">¥{withholdingSummary.annualTotal.totalTax.toLocaleString()}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          {/* 3. 算定基礎届（4・5・6月 3ヶ月平均自動集計） */}
          {docType === 'santei_kiso' && (
            <div className="space-y-3">
              <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3 text-xs text-indigo-900 font-bold">
                🏛️ 毎年7月1日〜10日提出の「算定基礎届（定時決定）」用に、4月・5月・6月の確定給与から支払基礎日数（正社員17日以上・短時間11日以上）を自動判定し、新標準報酬月額を自動算出しています。
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse border border-slate-300">
                  <thead>
                    <tr className="bg-slate-100 font-black text-slate-700">
                      <th className="border border-slate-300 p-2 text-left">氏名</th>
                      <th className="border border-slate-300 p-2 text-right">4月(日数/報酬)</th>
                      <th className="border border-slate-300 p-2 text-right">5月(日数/報酬)</th>
                      <th className="border border-slate-300 p-2 text-right">6月(日数/報酬)</th>
                      <th className="border border-slate-300 p-2 text-right bg-blue-50">平均報酬月額</th>
                      <th className="border border-slate-300 p-2 text-right">現行標準報酬</th>
                      <th className="border border-slate-300 p-2 text-right bg-indigo-50">改定推奨標準報酬</th>
                      <th className="border border-slate-300 p-2 text-left">判定メモ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {santeiRows.map(r => (
                      <tr key={r.userId} className={r.isChanged ? 'bg-amber-50/50' : 'hover:bg-slate-50'}>
                        <td className="border border-slate-300 p-2 font-bold text-slate-800 whitespace-nowrap">{r.userName}</td>
                        <td className="border border-slate-300 p-2 text-right font-mono">{r.aprilDays}日 / ¥{r.aprilAmount.toLocaleString()}</td>
                        <td className="border border-slate-300 p-2 text-right font-mono">{r.mayDays}日 / ¥{r.mayAmount.toLocaleString()}</td>
                        <td className="border border-slate-300 p-2 text-right font-mono">{r.juneDays}日 / ¥{r.juneAmount.toLocaleString()}</td>
                        <td className="border border-slate-300 p-2 text-right font-mono font-bold bg-blue-50/40">¥{r.averageRemuneration.toLocaleString()}</td>
                        <td className="border border-slate-300 p-2 text-right font-mono">¥{r.currentHealthStd.toLocaleString()}</td>
                        <td className="border border-slate-300 p-2 text-right font-mono font-black text-indigo-800 bg-indigo-50/40">
                          ¥{r.recommendedStd.toLocaleString()}
                          {r.isChanged && <span className="ml-1 text-[9px] bg-amber-400 text-slate-900 px-1.5 py-0.2 rounded-full">改定</span>}
                        </td>
                        <td className="border border-slate-300 p-2 text-[11px] text-slate-600">{r.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
