import type { Metadata } from 'next';
import DinoCheck from './DinoCheck';

export const metadata: Metadata = { title: 'T-rex check' };

export default function Page() {
  return <DinoCheck />;
}
