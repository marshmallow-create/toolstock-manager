import Link from 'next/link';
import type { StockFilter } from '@/lib/inventory/stock-summary';

type Summary = { total: number; zero: number; reorder: number; onOrder: number };
const count = (value: number) => value.toLocaleString('ja-JP');

/** 工具管理者が最初に見る「対応が必要な工具」の件数。カードから該当工具の一覧へ絞り込める。 */
export function StockSummaryCards({ summary, pendingOrderCount, current }: { summary: Summary; pendingOrderCount: number; current?: StockFilter }) {
 return <section aria-label="在庫の状況" className="stock-summary">
  <Link href="/dashboard?stock=zero" aria-current={current === 'zero' ? 'true' : undefined} className={'summary-card ' + (summary.zero ? 'summary-card--alert' : 'summary-card--calm')}>
   <span className="summary-label">在庫切れ</span>
   <span className="summary-value">{count(summary.zero)}<span className="summary-unit">件</span></span>
   <span className="summary-hint">在庫が0の工具</span>
  </Link>
  <Link href="/dashboard?stock=reorder" aria-current={current === 'reorder' ? 'true' : undefined} className={'summary-card ' + (summary.reorder ? 'summary-card--warn' : 'summary-card--calm')}>
   <span className="summary-label">発注ライン割れ</span>
   <span className="summary-value">{count(summary.reorder)}<span className="summary-unit">件</span></span>
   <span className="summary-hint">在庫＋発注済みが発注ライン未満</span>
  </Link>
  <Link href="/orders" className={'summary-card ' + (pendingOrderCount ? 'summary-card--info' : 'summary-card--calm')}>
   <span className="summary-label">発注リスト</span>
   <span className="summary-value">{count(pendingOrderCount)}<span className="summary-unit">件</span></span>
   <span className="summary-hint">発注の確認待ち</span>
  </Link>
  <div className="summary-card summary-card--calm">
   <span className="summary-label">入荷待ち</span>
   <span className="summary-value">{count(summary.onOrder)}<span className="summary-unit">件</span></span>
   <span className="summary-hint">発注済みで未入庫がある工具</span>
  </div>
  <Link href="/dashboard" aria-current={current ? undefined : 'true'} className="summary-card summary-card--calm">
   <span className="summary-label">有効な工具</span>
   <span className="summary-value summary-value--total">{count(summary.total)}<span className="summary-unit">件</span></span>
   <span className="summary-hint">すべての工具を表示</span>
  </Link>
 </section>;
}
