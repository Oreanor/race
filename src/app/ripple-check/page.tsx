import type { Metadata } from 'next';
import RippleCheck from './RippleCheck';

export const metadata: Metadata = { title: 'Ripple check' };

export default function Page() {
  return <RippleCheck />;
}
