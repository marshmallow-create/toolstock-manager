import { pageUser } from '@/lib/auth/server';
import { can } from '@/lib/auth/permissions';
import { ToolsList } from '@/components/tools-list';
import { WorkspaceShell } from '@/components/workspace-shell';
import { StockSummaryCards } from '@/components/stock-summary-cards';
import { queryText, type Search } from '@/components/masters';
import { getDb } from '@/lib/db';
import { stockFilterValue, stockSummary } from '@/lib/inventory/stock-summary';
export default async function Dashboard({ searchParams }: { searchParams: Promise<Search> }) {
 const user = await pageUser('inventory:read'), search = await searchParams;
 const db = getDb();
 const [pendingOrderCount, summary] = await Promise.all([db.orderListEntry.count(), stockSummary(db)]);
 return <WorkspaceShell title="マイページ" user={user} page="dashboard" pendingOrderCount={pendingOrderCount}>
  {queryText(search.denied) && <p role="alert" className="mb-3 rounded bg-red-50 p-4 text-red-800">この画面にアクセスする権限がありません。</p>}
  <StockSummaryCards summary={summary} pendingOrderCount={pendingOrderCount} current={stockFilterValue(search.stock)} />
  <ToolsList search={search} canExport={can(user.role,'tools:export')} />
 </WorkspaceShell>;
}
