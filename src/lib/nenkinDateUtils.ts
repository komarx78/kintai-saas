/**
 * 生年月日を年金機構公式元号コード（元号数字-YYMMDD）に変換
 * 元号: 1.明治 3.大正 5.昭和 7.平成 9.令和
 */
export const formatNenkinBirthDate = (birthDateStr?: string): string => {
  if (!birthDateStr) return '';
  const parts = birthDateStr.split('-');
  if (parts.length !== 3) return birthDateStr;
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  const d = parseInt(parts[2], 10);
  if (isNaN(y) || isNaN(m) || isNaN(d)) return birthDateStr;

  const pad = (n: number) => String(n).padStart(2, '0');
  const mmdd = `${pad(m)}${pad(d)}`;

  if (y >= 2019) {
    return `9-${pad(y - 2018)}${mmdd}`;
  } else if (y >= 1989) {
    return `7-${pad(y - 1988)}${mmdd}`;
  } else if (y >= 1926) {
    return `5-${pad(y - 1925)}${mmdd}`;
  } else if (y >= 1912) {
    return `3-${pad(y - 1911)}${mmdd}`;
  } else {
    return `1-${pad(y - 1867)}${mmdd}`;
  }
};

/**
 * 支払日時点で満70歳以上かどうかを判定
 */
export const checkIfOver70 = (birthDateStr?: string, paymentDateStr?: string): boolean => {
  if (!birthDateStr || !paymentDateStr) return false;
  const birth = new Date(birthDateStr);
  const pay = new Date(paymentDateStr);
  if (isNaN(birth.getTime()) || isNaN(pay.getTime())) return false;

  // 満70歳到達日 ＝ 70年後の誕生日の前日（厚生年金保険法第9条・第14条）
  const age70Reached = new Date(birth.getFullYear() + 70, birth.getMonth(), birth.getDate() - 1);
  return pay.getTime() >= age70Reached.getTime();
};
