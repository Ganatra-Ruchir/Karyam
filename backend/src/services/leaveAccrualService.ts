/**
 * Kept as the entry point existing callers import. Accrual and quota maths live
 * in leaveBalanceService — there is exactly one implementation of each, backed
 * by the LeaveAccrual ledger.
 */
import { calculateQuotas, processMonthlyAccrual } from './leaveBalanceService';

export class LeaveAccrualService {
  static async processMonthlyAccrual(year: number, month: number) {
    return processMonthlyAccrual(year, month);
  }

  static async calculateProratedQuota(teamMemberId: string, year: number) {
    return calculateQuotas(teamMemberId, year);
  }
}
