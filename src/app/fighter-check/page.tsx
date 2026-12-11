import type { Metadata } from 'next';
import FighterCheck from './FighterCheck';

export const metadata: Metadata = { title: 'Fighter check' };

export default function Page() {
  return <FighterCheck />;
}
