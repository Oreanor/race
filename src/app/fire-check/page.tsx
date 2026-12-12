import type { Metadata } from 'next';
import FireCheck from './FireCheck';

export const metadata: Metadata = { title: 'Fire check' };

export default function Page() {
  return <FireCheck />;
}
