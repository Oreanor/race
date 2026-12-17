import type { Metadata } from 'next';
import WheelCheck from './WheelCheck';

export const metadata: Metadata = { title: 'Wheel check' };

export default function Page() {
  return <WheelCheck />;
}
