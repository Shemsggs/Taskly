import type { Metadata } from 'next';
import '@fontsource-variable/inter';
import './styles.css';

export const metadata: Metadata = {
  title: 'Taskly',
  description: 'Plan projects and track work with your team.',
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
