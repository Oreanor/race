import type { Metadata } from 'next';
import MechCheck from './MechCheck';

export const metadata: Metadata = { title: 'Mech check' };

export default function Page() {
  return <MechCheck />;
}
