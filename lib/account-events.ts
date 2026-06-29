export const ACCOUNT_BALANCE_CHANGED_EVENT = "aimj:account-balance-changed";

export function emitAccountBalanceChanged(detail?: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(ACCOUNT_BALANCE_CHANGED_EVENT, { detail }));
}
