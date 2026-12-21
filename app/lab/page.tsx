import { Suspense } from 'react';
import { Loader2 } from 'lucide-react';
import { LabHome } from '@/components/lab/LabHome';

export default function LabPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[60vh] flex items-center justify-center p-6">
          <div className="flex items-center gap-2 text-sm text-[var(--jx-text-2)]">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
            <span>Loading Engine Lab...</span>
          </div>
        </div>
      }
    >
      <LabHome />
    </Suspense>
  );
}
