import type {Metadata} from 'next';
import type {ReactNode} from 'react';

import './globals.css';

/** Metadata for the Buddee application. */
export const metadata: Metadata = {
  title: 'Buddee',
  description: 'Статус подключения к серверу Buddee',
};

/** Renders the common document layout. */
export default function RootLayout({children}: {children: ReactNode}) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
