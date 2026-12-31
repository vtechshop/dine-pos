import mongoose from 'mongoose';
import DailyCounter from '../models/DailyCounter';

// Kept after a hotel is deleted: who did what, and the money the hotel paid DinePOS.
const KEEP = new Set(['AuditLog', 'Subscription']);
const HOTEL_FIELDS = ['hotelId', 'orgHotelId', 'branchHotelId'];

/** Razorpay plan states in which the hotel can still be charged. */
export const LIVE_PLAN_STATES = ['authenticated', 'active', 'pending', 'halted'];

/** Why this hotel may not be deleted now; null when it may. */
export function deleteBlockedReason(
  hotel: { hotelName: string; status: string; rzpSubscriptionStatus?: string },
  branches: number,
  confirmName: unknown,
): { status: 400 | 409; message: string } | null {
  if (hotel.status === 'active') return { status: 409, message: 'This hotel has a paid plan. Suspend it first, then delete it.' };
  if (LIVE_PLAN_STATES.includes(hotel.rzpSubscriptionStatus || '')) {
    return { status: 409, message: 'This hotel still has a Razorpay subscription. Cancel it first, or the hotel will keep being charged.' };
  }
  if (branches > 0) return { status: 409, message: `This hotel has ${branches} branch${branches === 1 ? '' : 'es'}. Delete the branches first.` };
  if (typeof confirmName !== 'string' || confirmName.trim() !== hotel.hotelName.trim()) {
    return { status: 400, message: 'Type the hotel name exactly to delete it.' };
  }
  return null;
}

/**
 * Deletes everything stored for one hotel (menu, orders, bills, staff, customers, settings…) from
 * every collection that belongs to hotels. The Hotel record itself is left to the caller, to be
 * removed last, so a delete that stops half way can simply be run again.
 */
export async function deleteHotelData(hotelId: string): Promise<number> {
  const id = new mongoose.Types.ObjectId(hotelId);
  let removed = 0;
  for (const name of mongoose.modelNames()) {
    if (KEEP.has(name)) continue;
    const model = mongoose.model(name);
    const fields = HOTEL_FIELDS.filter(f => model.schema.path(f));
    if (fields.length === 0) continue;
    // On the collection itself, so no model hook can skip or soften the delete.
    const r = await model.collection.deleteMany({ $or: fields.map(f => ({ [f]: id })) });
    removed += r.deletedCount ?? 0;
  }
  // Bill / order number counters: key = "<PREFIX>-<YYYYMMDD>-<hotelId>"
  removed += (await DailyCounter.deleteMany({ key: { $regex: `-${hotelId}$` } })).deletedCount ?? 0;
  return removed;
}
