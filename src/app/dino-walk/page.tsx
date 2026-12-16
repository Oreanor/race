import type { Metadata } from 'next';
import WalkLab from '../mech-walk/WalkLab';

export const metadata: Metadata = { title: 'Походка динозавра · Omni Rider' };

export default function Page() {
  return <WalkLab dino />;
}
