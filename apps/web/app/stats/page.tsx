import type { Metadata, Viewport } from 'next';
import { League } from './league';
import './stats.css';

const title = 'היכל התהילה | הולדם';
const description = 'דירוג השחקנים, רווחים, ממוצעים ושיאים מכל משחקי הליגה.';
const images = ['https://texas-holdem-play.vercel.app/league-trophy.webp'];

export const metadata: Metadata = {
  title, description,
  openGraph: { title, description, images, locale: 'he_IL', type: 'website' },
  twitter: { title, description, images, card: 'summary_large_image' },
};
export const viewport: Viewport = { themeColor: '#0e0d0f' };

export default function StatsPage() {
  return <League />;
}
