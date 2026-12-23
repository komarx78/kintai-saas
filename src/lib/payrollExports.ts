/**
 * 給与計算 経理・振込・税務・異常値チェック・算定基礎届 統合エンジン
 * - 全銀（FB）データ出力（120バイト固定長 ＆ ネットバンクCSV）
 * - 会計仕訳CSV出力（マネーフォワード / freee / 弥生会計）
 * - 前月比較 ＆ 異常値自動検知エンジン
 * - 源泉所得税 納付書集計（毎月納付 / 納期特例）
 * - 算定基礎届（4・5・6月 17日判定 ＆ 3ヶ月平均自動算出）
 */

import type { ZenginCompanySettings } from './payrollEngine';

// ============================================================================
// 1. 全角カナ・英数字 ➔ 全銀規格（半角カナ大文字・40/30桁パディング）変換
// ============================================================================
const KANA_MAP: Record<string, string> = {
  'ア': 'ｱ', 'イ': 'ｲ', 'ウ': 'ｳ', 'エ': 'ｴ', 'オ': 'ｵ',
  'カ': 'ｶ', 'キ': 'ｷ', 'ク': 'ｸ', 'ケ': 'ｹ', 'コ': 'ｺ',
  'サ': 'ｻ', 'シ': 'ｼ', 'ス': 'ｽ', 'セ': 'ｾ', 'ソ': 'ｿ',
  'タ': 'ﾀ', 'チ': 'ﾁ', 'ツ': 'ﾂ', 'テ': 'ﾃ', 'ト': 'ﾄ',
  'ナ': 'ﾅ', 'ニ': 'ﾆ', 'ヌ': 'ﾇ', 'ネ': 'ﾈ', 'ノ': 'ﾉ',
  'ハ': 'ﾊ', 'ヒ': 'ﾋ', 'フ': 'ﾌ', 'ヘ': 'ﾍ', 'ホ': 'ﾎ',
  'マ': 'ﾏ', 'ミ': 'ﾐ', 'ム': 'ﾑ', 'メ': 'ﾒ', 'モ': 'ﾓ',
  'ヤ': 'ﾔ', 'ユ': 'ﾕ', 'ヨ': 'ﾖ',
  'ラ': 'ﾗ', 'リ': 'ﾘ', 'ル': 'ﾙ', 'レ': 'ﾚ', 'ロ': 'ﾛ',
  'ワ': 'ﾜ', 'ヲ': 'ｦ', 'ン': 'ﾝ',
  'ガ': 'ｶﾞ', 'ギ': 'ｷﾞ', 'グ': 'ｸﾞ', 'ゲ': 'ｹﾞ', 'ゴ': 'ｺﾞ',
  'ザ': 'ｻﾞ', 'ジ': 'ｼﾞ', 'ズ': 'ｽﾞ', 'ゼ': 'ｾﾞ', 'ゾ': 'ｿﾞ',
  'ダ': 'ﾀﾞ', 'ヂ': 'ﾁﾞ', 'ヅ': 'ﾂﾞ', 'デ': 'ﾃﾞ', 'ド': 'ﾄﾞ',
  'バ': 'ﾊﾞ', 'ビ': 'ﾋﾞ', 'ブ': 'ﾌﾞ', 'ベ': 'ﾍﾞ', 'ボ': 'ﾎﾞ',
  'パ': 'ﾊﾟ', 'ピ': 'ﾋﾟ', 'プ': 'ﾌﾟ', 'ペ': 'ﾍﾟ', 'ポ': 'ﾎﾟ',
  'ァ': 'ｱ', 'ィ': 'ｲ', 'ゥ': 'ｳ', 'ェ': 'ｴ', 'ォ': 'ｵ',
  'ッ': 'ﾂ', 'ャ': 'ﾔ', 'ュ': 'ﾕ', 'ョ': 'ﾖ', 'ヴ': 'ｳﾞ',
  'ー': '-', '－': '-', '　': ' ', '（': '(', '）': ')', '・': '.'
};

export function toZenginKana(input: string, maxLen: number): string {
  const normalized = (input || '')
    .replace(/[ぁ-ん]/g, s => String.fromCharCode(s.charCodeAt(0) + 0x60))
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xfee0))
    .toUpperCase();
  let out = '';
  for (const ch of normalized) {
    if (KANA_MAP[ch]) {
      out += KANA_MAP[ch];
    } else if (/^[A-Z0-9\-\.\(\)\/ ]$/.test(ch) || /^[\uFF61-\uFF9F]$/.test(ch)) {
      out += ch;
    } else {
      out += ' ';
    }
  }
  return out.slice(0, maxLen).padEnd(maxLen, ' ');
}

function padNum(val: string | number | undefined, len: number): string {
  const digits = String(val ?? '').replace(/\D/g, '');
  return digits.slice(-len).padStart(len, '0');
}

// 主要銀行名からの4桁銀行コード自動補完（未入力時の安全アシスト）
const MAJOR_BANK_CODES: Record<string, string> = {
  'みずほ': '0001', '三菱UFJ': '0005', '三菱ＵＦＪ': '0005', '三井住友': '0009', 'りそな': '0010',
  '埼玉りそな': '0017', 'ゆうちょ': '9900', '楽天': '0036', '住信SBI': '0038', 'SBI': '0038',
  'PayPay': '0033', 'GMOあおぞら': '0310', 'セブン': '0034', 'ソニー': '0035', 'イオン': '0040',
  '滋賀': '0157', '関西みらい': '0159', '京都': '0158', '南都': '0162', '池田泉州': '0161',
  '横浜': '0138', '千葉': '0134', '福岡': '0177', '広島': '0169', '静岡': '0149'
};

export function resolveBankCode(bankName?: string, explicitCode?: string): string {
  if (explicitCode && /^\d{4}$/.test(explicitCode.trim())) return explicitCode.trim();
  const name = bankName || '';
  for (const [key, code] of Object.entries(MAJOR_BANK_CODES)) {
    if (name.includes(key)) return code;
  }
  return '0000';
}

export interface ZenginTransferRow {
  employeeCode: string;
  employeeName: string;
  bankCode?: string;
  bankName: string;
  branchCode?: string;
  branchName: string;
  accountType: 'ordinary' | 'current' | string;
  accountNumber: string;
  accountHolder: string;
  amount: number;
}

/**
 * 🏦 全銀（FB）固定長120バイトフォーマット生成（11:給与振込 / 12:賞与振込）
 */
export function generateZenginFixedLength(
  company: Partial<ZenginCompanySettings>,
  paymentDateYmd: string, // YYYY-MM-DD
  rows: ZenginTransferRow[],
  kindCode: '11' | '12' = '11'
): string {
  const validRows = rows.filter(r => r.amount > 0);
  const mmdd = paymentDateYmd && paymentDateYmd.length >= 10
    ? `${paymentDateYmd.slice(5, 7)}${paymentDateYmd.slice(8, 10)}`
    : '0125';

  // 1. ヘッダーレコード（120バイト）
  const header = [
    '1', // データ区分: ヘッダー
    kindCode, // 種別コード: 11=給与振込 / 12=賞与振込
    '0', // コード区分: 0=JIS
    padNum(company.client_code || '0000000000', 10),
    toZenginKana(company.client_name_kana || 'ｶｲｼｬﾒｲ', 40),
    mmdd,
    padNum(company.bank_code || '0000', 4),
    toZenginKana(company.bank_name_kana || '', 15),
    padNum(company.branch_code || '000', 3),
    toZenginKana(company.branch_name_kana || '', 15),
    company.account_type === '2' ? '2' : '1',
    padNum(company.account_number || '0000000', 7),
    ' '.repeat(17)
  ].join('');

  // 2. データレコード（120バイト × 件数）
  const dataLines = validRows.map(r => {
    const accType = r.accountType === 'current' || r.accountType === '当座' || r.accountType === '2' ? '2' : '1';
    return [
      '2', // データ区分: データ
      padNum(resolveBankCode(r.bankName, r.bankCode), 4),
      toZenginKana(r.bankName || '', 15),
      padNum(r.branchCode || '000', 3),
      toZenginKana(r.branchName || '', 15),
      '0000', // 手形交換所番号（ダミー）
      accType,
      padNum(r.accountNumber || '0000000', 7),
      toZenginKana(r.accountHolder || r.employeeName, 30),
      padNum(Math.round(r.amount), 10),
      '0', // 新規コード
      padNum(r.employeeCode || '', 10),
      ' '.repeat(10),
      '7', // 振込指定区分: 7=電信
      ' ', // 識別表示
      ' '.repeat(7)
    ].join('');
  });

  // 3. トレーラーレコード（120バイト）
  const totalAmount = validRows.reduce((s, r) => s + Math.round(r.amount), 0);
  const trailer = [
    '8',
    padNum(validRows.length, 6),
    padNum(totalAmount, 12),
    ' '.repeat(101)
  ].join('');

  // 4. エンドレコード（120バイト）
  const end = '9' + ' '.repeat(119);

  return [header, ...dataLines, trailer, end].join('\r\n') + '\r\n';
}

/**
 * 🏦 ネットバンキング向け 全銀CSV生成（住信SBI / GMOあおぞら / 楽天銀行 等）
 */
export function generateZenginCsv(rows: ZenginTransferRow[]): string {
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = ['銀行コード', '銀行名', '支店コード', '支店名', '預金種目(1:普通/2:当座)', '口座番号', '受取人名(半角カナ)', '振込金額', '従業員氏名(参照用)'];
  const lines = rows
    .filter(r => r.amount > 0)
    .map(r => [
      resolveBankCode(r.bankName, r.bankCode),
      r.bankName || '',
      padNum(r.branchCode || '000', 3),
      r.branchName || '',
      (r.accountType === 'current' || r.accountType === '当座' || r.accountType === '2') ? '2' : '1',
      padNum(r.accountNumber || '', 7),
      toZenginKana(r.accountHolder || r.employeeName, 30).trim(),
      Math.round(r.amount),
      r.employeeName
    ].map(esc).join(','));
  return '\uFEFF' + [headers.map(esc).join(','), ...lines].join('\r\n');
}

// ============================================================================
// 2. 会計仕訳CSV出力（マネーフォワードクラウド会計 / freee / 弥生会計）
// ============================================================================
export type AccountingSoftwareFormat = 'mf' | 'freee' | 'yayoi';

export interface PayrollJournalTotals {
  yearMonth: string; // YYYY-MM
  paymentDate: string; // YYYY-MM-DD
  totalSalaryTaxable: number; // 給料手当または賞与（通勤費除く）
  totalCommuting: number; // 通勤交通費
  totalHealthAndNursing: number; // 預り金（健康保険・介護保険）
  totalPension: number; // 預り金（厚生年金）
  totalEmployment: number; // 預り金（雇用保険）
  totalIncomeTax: number; // 預り金（源泉所得税）
  totalResidentTax: number; // 預り金（住民税）
  totalOtherDeductions: number; // その他控除（社宅・立替等）
  totalNetPay: number; // 未払費用（差引支給額）
  isBonus?: boolean; // 賞与仕訳モード
  customTitle?: string;
}

export function generateAccountingJournalCsv(
  format: AccountingSoftwareFormat,
  totals: PayrollJournalTotals
): string {
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const dateSlash = (totals.paymentDate || `${totals.yearMonth}-25`).replace(/-/g, '/');
  const desc = totals.customTitle || (totals.isBonus ? `${totals.yearMonth} 賞与計上` : `${totals.yearMonth}度 給与計上`);
  const salaryAccountName = totals.isBonus ? '賞与' : '給料手当';
  const payableSubName = totals.isBonus ? '未払賞与' : '未払給与';

  const debitRows: Array<{ account: string; sub: string; tax: string; amount: number }> = [];
  if (totals.totalSalaryTaxable > 0) {
    debitRows.push({ account: salaryAccountName, sub: '', tax: '対象外', amount: Math.round(totals.totalSalaryTaxable) });
  }
  if (totals.totalCommuting > 0) {
    debitRows.push({ account: '旅費交通費', sub: '通勤手当', tax: '課対仕入10%', amount: Math.round(totals.totalCommuting) });
  }

  const creditRows: Array<{ account: string; sub: string; tax: string; amount: number }> = [];
  if (totals.totalHealthAndNursing > 0) {
    creditRows.push({ account: '預り金', sub: '健康保険料', tax: '対象外', amount: Math.round(totals.totalHealthAndNursing) });
  }
  if (totals.totalPension > 0) {
    creditRows.push({ account: '預り金', sub: '厚生年金保険料', tax: '対象外', amount: Math.round(totals.totalPension) });
  }
  if (totals.totalEmployment > 0) {
    creditRows.push({ account: '預り金', sub: '雇用保険料', tax: '対象外', amount: Math.round(totals.totalEmployment) });
  }
  if (totals.totalIncomeTax > 0) {
    creditRows.push({ account: '預り金', sub: '源泉所得税', tax: '対象外', amount: Math.round(totals.totalIncomeTax) });
  }
  if (totals.totalResidentTax > 0) {
    creditRows.push({ account: '預り金', sub: '住民税', tax: '対象外', amount: Math.round(totals.totalResidentTax) });
  }
  if (totals.totalOtherDeductions > 0) {
    creditRows.push({ account: '預り金', sub: 'その他控除', tax: '対象外', amount: Math.round(totals.totalOtherDeductions) });
  }
  if (totals.totalNetPay > 0) {
    creditRows.push({ account: '未払費用', sub: payableSubName, tax: '対象外', amount: Math.round(totals.totalNetPay) });
  }

  const maxRows = Math.max(debitRows.length, creditRows.length);

  if (format === 'mf') {
    const headers = [
      '取引No', '取引日', '借方勘定科目', '借方補助科目', '借方税区分', '借方金額(円)',
      '貸方勘定科目', '貸方補助科目', '貸方税区分', '貸方金額(円)', '摘要'
    ];
    const lines = [];
    for (let i = 0; i < maxRows; i++) {
      const d = debitRows[i];
      const c = creditRows[i];
      lines.push([
        '1', dateSlash,
        d?.account || '', d?.sub || '', d?.tax || '', d ? d.amount : '',
        c?.account || '', c?.sub || '', c?.tax || '', c ? c.amount : '',
        desc
      ].map(esc).join(','));
    }
    return '\uFEFF' + [headers.map(esc).join(','), ...lines].join('\r\n');
  }

  if (format === 'freee') {
    const headers = ['収支区分', '管理番号', '発生日', '勘定科目', '税区分', '金額', '備考', '品目'];
    const lines: string[] = [];
    debitRows.forEach(d => {
      lines.push(['支出', '1', totals.paymentDate, d.account, d.tax, d.amount, desc, d.sub].map(esc).join(','));
    });
    creditRows.forEach(c => {
      lines.push(['支出', '1', totals.paymentDate, c.account, c.tax, -c.amount, desc, c.sub].map(esc).join(','));
    });
    return '\uFEFF' + [headers.map(esc).join(','), ...lines].join('\r\n');
  }

  // 弥生会計 仕訳インポート形式
  const headers = ['識別フラグ', '伝票No', '決算', '取引日付', '借方勘定科目', '借方補助科目', '借方税区分', '借方金額', '貸方勘定科目', '貸方補助科目', '貸方税区分', '貸方金額', '摘要'];
  const lines = [];
  for (let i = 0; i < maxRows; i++) {
    const d = debitRows[i];
    const c = creditRows[i];
    const flag = i === 0 ? '2110' : (i === maxRows - 1 ? '2101' : '2100');
    lines.push([
      flag, '1', '', dateSlash,
      d?.account || '', d?.sub || '', d?.tax || '', d ? d.amount : '',
      c?.account || '', c?.sub || '', c?.tax || '', c ? c.amount : '',
      desc
    ].map(esc).join(','));
  }
  return '\uFEFF' + [headers.map(esc).join(','), ...lines].join('\r\n');
}

// ============================================================================
// 3. 前月比較 ＆ 異常値自動チェックエンジン
// ============================================================================
export interface PayrollAnomalyItem {
  userId: string;
  userName: string;
  severity: 'error' | 'warning' | 'info';
  title: string;
  detail: string;
}

export interface PrevMonthComparison {
  prevNetSalary: number;
  diffNetSalary: number;
  diffPercent: number | null;
  prevTotalEarnings: number;
  diffTotalEarnings: number;
}

export function analyzePayrollAnomalies(
  currentPayslips: any[],
  prevPayslips: any[],
  profilesMap: Record<string, any>
): {
  anomalies: PayrollAnomalyItem[];
  comparisonMap: Record<string, PrevMonthComparison>;
} {
  const prevMap = new Map<string, any>();
  prevPayslips.forEach(p => {
    if (p.user_id) prevMap.set(p.user_id, p);
  });

  const anomalies: PayrollAnomalyItem[] = [];
  const comparisonMap: Record<string, PrevMonthComparison> = {};

  currentPayslips.forEach(slip => {
    const uid = slip.user_id;
    const uname = slip.user_name || slip.user?.name || '従業員';
    const prof = profilesMap[uid];
    const prev = prevMap.get(uid);

    const curNet = Number(slip.net_salary || 0);
    const curGross = Number(slip.total_earnings || 0);
    const salType = prof?.salary_type || slip.salary_type || 'monthly';
    const workDays = Number(slip.work_days || 0);
    const actualHours = Number(slip.actual_hours || 0);
    const hourlyWage = Number(prof?.hourly_wage ?? slip.hourly_wage ?? 0);
    const baseMaster = Number(prof?.base_salary ?? 0);

    // 🕒 時給制・日給制の必須入力（単価・日数・時間）抜け漏れチェック
    if (salType === 'hourly') {
      if (hourlyWage <= 0) {
        anomalies.push({
          userId: uid,
          userName: uname,
          severity: 'error',
          title: '時給単価が未設定（¥0）',
          detail: '「給与マスタ設定」から時給単価（円/時間）を登録してください。'
        });
      }
      if (workDays > 0 && actualHours <= 0) {
        anomalies.push({
          userId: uid,
          userName: uname,
          severity: 'error',
          title: `出勤 ${workDays}日 なのに労働時間が 0h`,
          detail: '退勤打刻漏れ、または労働時間（h）の未入力があります。「給与を一括微調整」または「出勤簿」で時間を入力してください。'
        });
      } else if (actualHours > 0 && workDays <= 0) {
        anomalies.push({
          userId: uid,
          userName: uname,
          severity: 'warning',
          title: `労働 ${actualHours}h なのに出勤日数が 0日`,
          detail: '1日往復交通費（日額×出勤日数）や日額税表に影響するため、出勤日数も入力してください。'
        });
      }
    } else if (salType === 'daily') {
      if (baseMaster <= 0 && Number(slip.base_salary || 0) <= 0) {
        anomalies.push({
          userId: uid,
          userName: uname,
          severity: 'error',
          title: '日給単価が未設定（¥0）',
          detail: '「給与マスタ設定」から日給単価（円/日）を登録してください。'
        });
      }
      if (actualHours > 0 && workDays <= 0) {
        anomalies.push({
          userId: uid,
          userName: uname,
          severity: 'error',
          title: `労働 ${actualHours}h なのに出勤日数が 0日`,
          detail: '日給制は「出勤日数 × 日給単価」で計算されるため、出勤日数を入力してください。'
        });
      }
    }

    if (prev) {
      const prevNet = Number(prev.net_salary || 0);
      const prevGross = Number(prev.total_earnings || 0);
      const diffNet = curNet - prevNet;
      const diffPct = prevNet > 0 ? Math.round((diffNet / prevNet) * 100) : null;
      comparisonMap[uid] = {
        prevNetSalary: prevNet,
        diffNetSalary: diffNet,
        diffPercent: diffPct,
        prevTotalEarnings: prevGross,
        diffTotalEarnings: curGross - prevGross
      };

      // 前月比 ±20% 超の大幅変動アラート
      if (diffPct !== null && Math.abs(diffPct) >= 20 && Math.abs(diffNet) >= 15000) {
        anomalies.push({
          userId: uid,
          userName: uname,
          severity: 'warning',
          title: `手取り前月比 ${diffPct > 0 ? '+' : ''}${diffPct}%`,
          detail: `前月 ¥${prevNet.toLocaleString()} ➔ 今月 ¥${curNet.toLocaleString()}（差額 ${diffNet > 0 ? '+' : ''}¥${diffNet.toLocaleString()}）`
        });
      }

      // 前月は住民税があったのに今月0円になった警告
      if (Number(prev.resident_tax || 0) > 0 && Number(slip.resident_tax || 0) === 0) {
        anomalies.push({
          userId: uid,
          userName: uname,
          severity: 'warning',
          title: '住民税が0円に変化',
          detail: `前月は ¥${Number(prev.resident_tax).toLocaleString()} 控除されていましたが、今月は0円です（6月切替・退職以外は要確認）`
        });
      }
    }

    // 手取り0円・マイナス警告
    if (curGross > 0 && curNet <= 0) {
      anomalies.push({
        userId: uid,
        userName: uname,
        severity: 'error',
        title: '差引支給額が0円以下',
        detail: `総支給 ¥${curGross.toLocaleString()} に対し控除合計が上回っています。`
      });
    }

    // 振込先口座未登録チェック
    if (curNet > 0 && (!prof?.bank_name || !prof?.account_number)) {
      anomalies.push({
        userId: uid,
        userName: uname,
        severity: 'warning',
        title: '振込口座が未登録',
        detail: '全銀振込データ出力前に口座情報を登録してください。'
      });
    }

    // 36協定 残業45時間超アラート
    if (Number(slip.overtime_hours || 0) >= 45) {
      anomalies.push({
        userId: uid,
        userName: uname,
        severity: Number(slip.overtime_hours) >= 60 ? 'error' : 'warning',
        title: `残業 ${slip.overtime_hours}時間（36協定注意）`,
        detail: Number(slip.overtime_hours) >= 60 ? '月60時間超のため50%割増賃金が適用されています。' : '月45時間を超過しています。'
      });
    }

    // 🛡️ 扶養内パート・アルバイト（社会保険未加入の時給制）の年収の壁（月8.8万=106万壁 / 月10.83万=130万壁）超過ペース検知
    const isSocialUnjoinedHourly = salType === 'hourly' && prof?.health_insurance_enabled === false && prof?.pension_insurance_enabled === false;
    if (isSocialUnjoinedHourly) {
      const wageExcludingCommuting = Math.max(0, curGross - Number(slip.commuting_allowance || 0));
      if (curGross >= 108334) {
        anomalies.push({
          userId: uid,
          userName: uname,
          severity: 'warning',
          title: `扶養の壁(130万円ペース)超過注意: 月額 ¥${curGross.toLocaleString()}`,
          detail: '社保未加入パートですが、通勤費込み月額が108,334円（年換算130万円）以上となっています。扶養内希望の場合はシフト調整をご確認ください。'
        });
      } else if (wageExcludingCommuting >= 88000) {
        anomalies.push({
          userId: uid,
          userName: uname,
          severity: 'info',
          title: `社保加入目安(月8.8万円)超過: 通勤費除き ¥${wageExcludingCommuting.toLocaleString()}`,
          detail: '所定内賃金が月88,000円（年換算106万円）以上のペースです（週20時間以上等の要件を満たす場合は社保加入対象）。'
        });
      }
    }

    // 日割り適用中のお知らせ
    if (slip.prorated_applied) {
      anomalies.push({
        userId: uid,
        userName: uname,
        severity: 'info',
        title: '入退社 日割り計算を適用中',
        detail: slip.proration_note || '月途中の入退社のため基本給・固定手当を日割り算出しています。'
      });
    }
  });

  return { anomalies, comparisonMap };
}

// ============================================================================
// 4. 源泉所得税 納付書集計（毎月納付 / 納期特例 1-6月・7-12月）
// ============================================================================
export interface WithholdingTaxMonthlyRow {
  yearMonth: string;
  monthNum: number;
  headcount: number;
  totalTaxableEarnings: number;
  totalIncomeTax: number;
}

export function buildWithholdingTaxSummary(
  year: number,
  allPayslips: any[],
  allBonuses: any[] = []
): {
  monthlyRows: WithholdingTaxMonthlyRow[];
  firstHalf: { headcount: number; totalEarnings: number; totalTax: number }; // 1〜6月（7/10納付）
  secondHalf: { headcount: number; totalEarnings: number; totalTax: number }; // 7〜12月（翌1/20納付）
  annualTotal: { headcount: number; totalEarnings: number; totalTax: number };
} {
  const monthlyRows: WithholdingTaxMonthlyRow[] = [];

  for (let m = 1; m <= 12; m++) {
    const ym = `${year}-${String(m).padStart(2, '0')}`;
    const slips = allPayslips.filter(p => p.year_month === ym && (p.status === 'published' || Number(p.total_earnings || 0) > 0));
    const bonuses = allBonuses.filter(b => {
      const d = String(b.payment_date || b.year_month || '');
      return d.startsWith(ym);
    });

    const headcount = slips.length + bonuses.length;
    const totalTaxableEarnings =
      slips.reduce((s, p) => s + Math.max(0, Number(p.total_earnings || 0) - Number(p.commuting_allowance || 0)), 0) +
      bonuses.reduce((s, b) => s + Number(b.bonus_gross || b.bonus_amount || b.gross_amount || 0), 0);
    const totalIncomeTax =
      slips.reduce((s, p) => s + Number(p.income_tax || 0), 0) +
      bonuses.reduce((s, b) => s + Number(b.income_tax || 0), 0);

    monthlyRows.push({
      yearMonth: ym,
      monthNum: m,
      headcount,
      totalTaxableEarnings,
      totalIncomeTax
    });
  }

  const sumRows = (rows: WithholdingTaxMonthlyRow[]) => ({
    headcount: rows.reduce((s, r) => s + r.headcount, 0),
    totalEarnings: rows.reduce((s, r) => s + r.totalTaxableEarnings, 0),
    totalTax: rows.reduce((s, r) => s + r.totalIncomeTax, 0)
  });

  return {
    monthlyRows,
    firstHalf: sumRows(monthlyRows.slice(0, 6)),
    secondHalf: sumRows(monthlyRows.slice(6, 12)),
    annualTotal: sumRows(monthlyRows)
  };
}

// ============================================================================
// 5. 算定基礎届（定時決定：4・5・6月 支払基礎日数17日判定 ＆ 平均報酬月額算出）
// ============================================================================
export interface SanteiKisoEmployeeRow {
  userId: string;
  userName: string;
  department: string;
  aprilDays: number;
  aprilAmount: number;
  mayDays: number;
  mayAmount: number;
  juneDays: number;
  juneAmount: number;
  validMonthsCount: number;
  averageRemuneration: number;
  currentHealthStd: number;
  recommendedStd: number;
  isChanged: boolean;
  note: string;
}

const STANDARD_REMUNERATION_STEPS = [
  58000, 68000, 78000, 88000, 98000, 104000, 110000, 118000, 126000, 134000,
  142000, 150000, 160000, 170000, 180000, 190000, 200000, 220000, 240000, 260000,
  280000, 300000, 320000, 340000, 360000, 380000, 410000, 440000, 470000, 500000,
  530000, 560000, 590000, 620000, 650000, 680000, 710000, 750000, 790000, 830000,
  880000, 930000, 980000, 1030000, 1090000, 1150000, 1210000, 1270000, 1330000, 1390000
];

function matchStandardRemuneration(avg: number): number {
  if (avg <= 0) return 0;
  for (let i = 0; i < STANDARD_REMUNERATION_STEPS.length; i++) {
    const step = STANDARD_REMUNERATION_STEPS[i];
    const next = STANDARD_REMUNERATION_STEPS[i + 1];
    if (!next) return step;
    const midpoint = (step + next) / 2;
    if (avg < midpoint) return step;
  }
  return STANDARD_REMUNERATION_STEPS[STANDARD_REMUNERATION_STEPS.length - 1];
}

export function calculateSanteiKisoReport(
  year: number,
  users: any[],
  allPayslips: any[],
  profilesMap: Record<string, any>
): SanteiKisoEmployeeRow[] {
  const ym4 = `${year}-04`;
  const ym5 = `${year}-05`;
  const ym6 = `${year}-06`;

  return users.map(u => {
    const prof = profilesMap[u.id] || {};
    const slip4 = allPayslips.find(p => p.user_id === u.id && p.year_month === ym4);
    const slip5 = allPayslips.find(p => p.user_id === u.id && p.year_month === ym5);
    const slip6 = allPayslips.find(p => p.user_id === u.id && p.year_month === ym6);

    const getDays = (s: any) => {
      if (!s) return 0;
      const worked = Number(s.work_days || 0) + Number(s.paid_leave_days || 0);
      // 月給制で打刻省略（0日）かつ総支給ありの場合は暦日数30日として扱う
      if (worked === 0 && Number(s.total_earnings || 0) > 0 && (s.salary_type === 'monthly' || prof.salary_type === 'monthly')) {
        return 30;
      }
      return worked;
    };

    const d4 = getDays(slip4);
    const a4 = Number(slip4?.total_earnings || 0);
    const d5 = getDays(slip5);
    const a5 = Number(slip5?.total_earnings || 0);
    const d6 = getDays(slip6);
    const a6 = Number(slip6?.total_earnings || 0);

    // 支払基礎日数17日以上の月のみ算定対象（一般被保険者基準）
    const minDays = (prof.salary_type === 'hourly' || u.employment_type === 'part-time') ? 11 : 17;
    const validAmounts: number[] = [];
    if (d4 >= minDays && a4 > 0) validAmounts.push(a4);
    if (d5 >= minDays && a5 > 0) validAmounts.push(a5);
    if (d6 >= minDays && a6 > 0) validAmounts.push(a6);

    const avg = validAmounts.length > 0
      ? Math.floor(validAmounts.reduce((s, v) => s + v, 0) / validAmounts.length)
      : 0;
    const currentStd = Number(prof.health_standard_monthly_remuneration || 0);
    const recStd = matchStandardRemuneration(avg);

    return {
      userId: u.id,
      userName: u.name || '従業員',
      department: u.department || '-',
      aprilDays: d4,
      aprilAmount: a4,
      mayDays: d5,
      mayAmount: a5,
      juneDays: d6,
      juneAmount: a6,
      validMonthsCount: validAmounts.length,
      averageRemuneration: avg,
      currentHealthStd: currentStd,
      recommendedStd: recStd,
      isChanged: recStd > 0 && currentStd > 0 && recStd !== currentStd,
      note: validAmounts.length === 0
        ? `4〜6月の確定給与データなし（基準${minDays}日）`
        : validAmounts.length < 3
        ? `${minDays}日以上の${validAmounts.length}ヶ月平均で算定`
        : '3ヶ月平均で正常算定'
    };
  });
}

// ============================================================================
// 6. 現場時短ユーティリティ：HH:MM ➔ 10進時間変換 / 全項目給与台帳CSV / 勤怠CSV取込
// ============================================================================

/**
 * ⏱️ 紙タイムカード等の「85:30」「85時間30分」を 85.5 時間に自動変換（通常の 85.5 もそのまま解釈）
 */
export function parseFlexibleHoursInput(raw: string | number): number {
  if (typeof raw === 'number') return isNaN(raw) ? 0 : Math.max(0, raw);
  const str = String(raw || '').trim()
    .replace(/[０-９]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xfee0))
    .replace(/：/g, ':');
  if (!str) return 0;

  const colonMatch = str.match(/^(\d+)\s*:\s*(\d{1,2})$/);
  if (colonMatch) {
    const h = parseInt(colonMatch[1], 10) || 0;
    const m = parseInt(colonMatch[2], 10) || 0;
    return Number((h + m / 60).toFixed(2));
  }
  const jpMatch = str.match(/^(\d+)\s*時間\s*(\d{1,2})?\s*分?$/);
  if (jpMatch) {
    const h = parseInt(jpMatch[1], 10) || 0;
    const m = parseInt(jpMatch[2] || '0', 10) || 0;
    return Number((h + m / 60).toFixed(2));
  }
  const val = parseFloat(str);
  return isNaN(val) ? 0 : Math.max(0, val);
}

/**
 * 📊 全項目フル給与台帳CSV生成（会社負担法定福利費概算・実質総人件費付き）
 */
export function generateFullPayrollLedgerCsv(
  yearMonth: string,
  payslips: any[],
  profilesMap: Record<string, any>,
  employerEmpInsRate: number = 0.0085
): string {
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = [
    '対象年月', '氏名', '部署', '給与形態', '契約単価/基本給マスタ',
    '出勤日数', '実労働時間(h)', '残業時間(h)', '深夜時間(h)', '休日時間(h)', '有給取得(日)', '欠勤日数(日)',
    '基本給(支給)', '有給休暇手当', '残業手当', '深夜手当', '休日手当',
    '役職手当', '資格手当', '住宅手当', '家族手当', '通勤手当', '特別手当', '欠勤・遅早控除', '総支給額(A)',
    '健康保険', '介護保険', '厚生年金', '雇用保険(本人)', '源泉所得税', '住民税', 'その他控除', '控除合計(B)',
    '差引手取額(A-B)', '会社負担社保概算(C)', '会社実質総人件費(A+C)'
  ];

  const rows = payslips.map(p => {
    const prof = profilesMap[p.user_id] || {};
    const name = p.user_name || p.user?.name || '従業員';
    const dept = p.user?.department || prof.department || '';
    const st = prof.salary_type || p.salary_type || 'monthly';
    const stLabel = st === 'hourly' ? '時給制' : st === 'daily' ? '日給制' : '月給制';
    const masterUnit = st === 'hourly' ? Number(prof.hourly_wage ?? p.hourly_wage ?? 0) : Number(prof.base_salary ?? p.base_salary ?? 0);

    const gross = Number(p.total_earnings || 0);
    const health = Number(p.health_insurance || 0);
    const nursing = Number(p.nursing_insurance || 0);
    const pension = Number(p.pension_insurance || 0);
    const empIns = Number(p.employment_insurance || 0);
    // 会社負担法定福利費概算＝健保・介護・厚年（労使折半＝同額）＋子ども子育て拠出金相当(0.36%)＋雇用保険事業主負担
    const employerEmpIns = (empIns > 0 || prof.employment_insurance_enabled) ? Math.round(gross * employerEmpInsRate) : 0;
    const employerChildCare = pension > 0 ? Math.round((prof.pension_standard_monthly_remuneration || gross) * 0.0036) : 0;
    const employerSocialEst = health + nursing + pension + employerEmpIns + employerChildCare;

    return [
      yearMonth,
      name,
      dept,
      stLabel,
      masterUnit,
      Number(p.work_days || 0),
      Number(p.actual_hours || 0),
      Number(p.overtime_hours || 0),
      Number(p.midnight_hours || 0),
      Number(p.holiday_hours || 0),
      Number(p.paid_leave_days || 0),
      Number(p.absence_days || 0),
      Number(p.base_salary || 0),
      Number(p.paid_leave_allowance || 0),
      Number(p.overtime_allowance || 0),
      Number(p.midnight_allowance || 0),
      Number(p.holiday_allowance || 0),
      Number(p.position_allowance || 0),
      Number(p.qualification_allowance || 0),
      Number(p.housing_allowance || 0),
      Number(p.family_allowance || 0),
      Number(p.commuting_allowance || 0),
      Number(p.special_allowance || 0),
      Number(p.absence_deduction || 0) + Number(p.late_early_deduction || 0),
      gross,
      health,
      nursing,
      pension,
      empIns,
      Number(p.income_tax || 0),
      Number(p.resident_tax || 0),
      Number(p.other_deductions || 0),
      Number(p.total_deductions || 0),
      Number(p.net_salary || 0),
      employerSocialEst,
      gross + employerSocialEst
    ].map(esc).join(',');
  });

  return '\uFEFF' + [headers.map(esc).join(','), ...rows].join('\r\n');
}

/**
 * 📥 一括勤怠・手当取込用テンプレートCSV生成
 */
export function generateBulkPayrollImportTemplateCsv(payslips: any[], profilesMap: Record<string, any>): string {
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = [
    '社員ID(変更不可)', '従業員氏名', '給与形態(参照)', '出勤日数', '実労働時間(85.5または85:30可)',
    'うち残業時間', '有給取得日数', '欠勤日数', '特別手当(円)', 'その他控除(円)'
  ];
  const rows = payslips.map(p => {
    const prof = profilesMap[p.user_id] || {};
    const st = prof.salary_type || p.salary_type || 'monthly';
    const stLabel = st === 'hourly' ? '時給' : st === 'daily' ? '日給' : '月給';
    return [
      p.user_id,
      p.user_name || p.user?.name || '従業員',
      stLabel,
      Number(p.work_days || 0),
      Number(p.actual_hours || 0),
      Number(p.overtime_hours || 0),
      Number(p.paid_leave_days || 0),
      Number(p.absence_days || 0),
      Number(p.special_allowance || 0),
      Number(p.other_deductions || 0)
    ].map(esc).join(',');
  });
  return '\uFEFF' + [headers.map(esc).join(','), ...rows].join('\r\n');
}

/**
 * 📤 勤怠・手当CSVパーサー（社員IDまたは氏名で柔軟マッチング）
 */
export function parseBulkPayrollImportCsv(csvText: string): Array<{
  userId?: string;
  userName?: string;
  work_days?: number;
  actual_hours?: number;
  overtime_hours?: number;
  paid_leave_days?: number;
  absence_days?: number;
  special_allowance?: number;
  other_deductions?: number;
}> {
  const clean = csvText.replace(/^\uFEFF/, '').trim();
  if (!clean) return [];
  const lines = clean.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length < 2) return [];

  const splitCsvLine = (line: string): string[] => {
    const res: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        res.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    res.push(cur.trim());
    return res;
  };

  const headerCols = splitCsvLine(lines[0]);
  const findCol = (keywords: string[]) =>
    headerCols.findIndex(h => keywords.some(k => h.includes(k)));

  const idxId = findCol(['社員ID', 'user_id', 'ID']);
  const idxName = findCol(['氏名', '名前', '従業員']);
  const idxDays = findCol(['出勤']);
  const idxHours = findCol(['実労働', '総労働', '労働時間']);
  const idxOt = findCol(['残業', '時間外']);
  const idxLeave = findCol(['有給', '有休']);
  const idxAbs = findCol(['欠勤']);
  const idxSpec = findCol(['特別手当', '臨時手当']);
  const idxDed = findCol(['その他控除', '控除']);

  const parsed: ReturnType<typeof parseBulkPayrollImportCsv> = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length === 0) continue;
    const item: any = {};
    if (idxId >= 0 && cols[idxId]) item.userId = cols[idxId];
    if (idxName >= 0 && cols[idxName]) item.userName = cols[idxName];
    if (idxDays >= 0 && cols[idxDays] !== undefined && cols[idxDays] !== '') item.work_days = parseFloat(cols[idxDays]) || 0;
    if (idxHours >= 0 && cols[idxHours] !== undefined && cols[idxHours] !== '') item.actual_hours = parseFlexibleHoursInput(cols[idxHours]);
    if (idxOt >= 0 && cols[idxOt] !== undefined && cols[idxOt] !== '') item.overtime_hours = parseFlexibleHoursInput(cols[idxOt]);
    if (idxLeave >= 0 && cols[idxLeave] !== undefined && cols[idxLeave] !== '') item.paid_leave_days = parseFloat(cols[idxLeave]) || 0;
    if (idxAbs >= 0 && cols[idxAbs] !== undefined && cols[idxAbs] !== '') item.absence_days = parseFloat(cols[idxAbs]) || 0;
    if (idxSpec >= 0 && cols[idxSpec] !== undefined && cols[idxSpec] !== '') item.special_allowance = parseInt(cols[idxSpec].replace(/,/g, ''), 10) || 0;
    if (idxDed >= 0 && cols[idxDed] !== undefined && cols[idxDed] !== '') item.other_deductions = parseInt(cols[idxDed].replace(/,/g, ''), 10) || 0;
    if (item.userId || item.userName) parsed.push(item);
  }
  return parsed;
}
