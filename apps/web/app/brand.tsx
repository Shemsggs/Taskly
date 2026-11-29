import { Columns3 } from 'lucide-react';

export function Brand() {
  return <div className="brand">
    <span className="brand-mark"><Columns3 size={19} aria-hidden /></span>
    <span className="brand-wordmark">TASKLY</span>
  </div>;
}
