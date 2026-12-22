import type { Metadata } from 'next';
import { League } from './league';
import './stats.css';

export const metadata: Metadata = {
  title: 'היכל התהילה | הולדם',
  description: 'דירוג השחקנים, רווחים, ממוצעים ושיאים מכל משחקי הליגה.',
};

export default function StatsPage() {
  return <League />;
}
