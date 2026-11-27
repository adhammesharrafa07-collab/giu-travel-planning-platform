import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'GIU Travel | Admin workspace',
  description: 'Administration workspace for the GIU Travel Planning Platform.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
