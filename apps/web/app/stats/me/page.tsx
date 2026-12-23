import type { Metadata } from 'next';
import { MyStats } from './my-stats';
import '../stats.css';

export const metadata: Metadata = { title: 'הסטטיסטיקות שלי | הולדם' };

export default function MyStatsPage() {
  return <MyStats />;
}
