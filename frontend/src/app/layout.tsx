import type { Metadata } from 'next';
import './globals.css';
import './community.css';
import './account.css';
import './member2-feedback.css';

export const metadata: Metadata = {
  title: 'GIU Travel | Plan with purpose',
  description: 'Manage your GIU Travel account and plan your next trip.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
