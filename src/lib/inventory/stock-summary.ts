import type { PrismaClient } from '../../generated/prisma/client';
import { needsReorder } from './reorder-point';

export type StockFilter = 'zero' | 'reorder';
export const stockFilters: Record<StockFilter, string> = { zero: '在庫切れ', reorder: '発注ライン割れ' };
export const stockFilterValue = (value: unknown): StockFilter | undefined => value === 'zero' || value === 'reorder' ? value : undefined;

type StockRow = { id: string; on_hand: number; on_order: number; reorder_point: number | null };

async function activeStockRows(db: PrismaClient) {
 return db.$queryRaw<StockRow[]>`
  SELECT t.id::text AS id,
   COALESCE((SELECT SUM(s.on_hand) FROM stock_balances s WHERE s.tool_id = t.id), 0)::int AS on_hand,
   COALESCE((SELECT SUM(o.stock_quantity - o.received_quantity - o.cancelled_quantity) FROM tool_orders o WHERE o.tool_id = t.id), 0)::int AS on_order,
   p.reorder_point
  FROM tools t LEFT JOIN inventory_policies p ON p.tool_id = t.id
  WHERE t.active`;
}

const matches = (row: StockRow, filter: StockFilter) => filter === 'zero' ? row.on_hand === 0 : needsReorder(row.on_hand, row.on_order, row.reorder_point ?? 0);

/** 有効な工具のうち、在庫状態の条件に該当する工具ID。 */
export async function toolIdsByStock(db: PrismaClient, filter: StockFilter) {
 return (await activeStockRows(db)).filter(row => matches(row, filter)).map(row => row.id);
}

/** マイページの管理サマリー。有効な工具だけを数える。 */
export async function stockSummary(db: PrismaClient) {
 const rows = await activeStockRows(db);
 return {
  total: rows.length,
  zero: rows.filter(row => matches(row, 'zero')).length,
  reorder: rows.filter(row => matches(row, 'reorder')).length,
  onOrder: rows.filter(row => row.on_order > 0).length,
 };
}
