import type { Metadata } from 'next';
import SmartTable from './smart-table';
import './smart-table.css';

export const metadata: Metadata = { title: 'השולחן הפיזי | הולדם' };

export default async function SmartTablePage({ params }: Readonly<{ params: Promise<{ sessionId: string }> }>) {
  const { sessionId } = await params;
  return <SmartTable sessionId={sessionId} />;
}
