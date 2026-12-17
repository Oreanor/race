import type { Metadata } from 'next';
import CarCheck from './CarCheck';

export const metadata: Metadata = { title: 'Car check' };

export default function Page() {
  return <CarCheck />;
}
