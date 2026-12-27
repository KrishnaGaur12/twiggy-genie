import './globals.css';
import type { ReactNode } from 'react';

export const metadata = { title: 'Twiggy Genie', description: 'Your food ordering assistant' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
