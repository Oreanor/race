import type { Metadata } from 'next';
import AlbumCheck from './AlbumCheck';

export const metadata: Metadata = { title: 'Album check' };

export default function Page() {
  return <AlbumCheck />;
}
