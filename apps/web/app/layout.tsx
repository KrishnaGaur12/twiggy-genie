import './globals.css';
import type { ReactNode } from 'react';
import { SpatialMotion } from './spatial-motion';

export const metadata = { title: 'Twiggy Genie', description: 'Your food ordering assistant' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <SpatialMotion />
        {children}
      </body>
    </html>
  );
}
