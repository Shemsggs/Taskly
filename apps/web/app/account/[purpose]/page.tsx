import { notFound } from 'next/navigation';
import { AccountPage } from '../../taskly';

export default async function AccountRoute({ params }: { params: Promise<{ purpose: string }> }) {
  const { purpose } = await params;
  if (purpose !== 'recover' && purpose !== 'verify' && purpose !== 'reset') notFound();
  return <AccountPage purpose={purpose} />;
}
