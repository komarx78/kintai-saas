export interface CustomAttendancePolicy {
  /** 個人スマホ・PCからの打刻を禁止し、会社タブレット（キオスク）専用にする */
  kiosk_only_punch: boolean;
  /** 従業員画面で有給休暇・代休の残数と年5日取得義務バナーを非表示にする */
  hide_paid_leave_balance: boolean;
  /** 従業員による当日の打刻取消・リセットボタンを非表示にする */
  hide_self_punch_undo: boolean;
  /** 共有タブレット（キオスク）で打刻時に共通4桁パスコード入力を求める */
  kiosk_require_pin: boolean;
  /** キオスク打刻時の共通4桁PIN（未設定時は '0000'） */
  kiosk_common_pin: string;
  /** 販売者・特権本部がロックした場合、企業側の会社設定画面からは変更不可（閲覧専用）にする */
  locked_by_superadmin: boolean;
}

export const DEFAULT_CUSTOM_ATTENDANCE_POLICY: CustomAttendancePolicy = {
  kiosk_only_punch: false,
  hide_paid_leave_balance: false,
  hide_self_punch_undo: false,
  kiosk_require_pin: false,
  kiosk_common_pin: '0000',
  locked_by_superadmin: false,
};

export const normalizeCustomAttendancePolicy = (raw: unknown): CustomAttendancePolicy => {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CUSTOM_ATTENDANCE_POLICY };
  }
  const obj = raw as Record<string, unknown>;
  return {
    kiosk_only_punch: Boolean(obj.kiosk_only_punch),
    hide_paid_leave_balance: Boolean(obj.hide_paid_leave_balance),
    hide_self_punch_undo: Boolean(obj.hide_self_punch_undo),
    kiosk_require_pin: Boolean(obj.kiosk_require_pin),
    kiosk_common_pin:
      typeof obj.kiosk_common_pin === 'string' && obj.kiosk_common_pin.trim().length > 0
        ? obj.kiosk_common_pin.trim().slice(0, 8)
        : '0000',
    locked_by_superadmin: Boolean(obj.locked_by_superadmin),
  };
};
