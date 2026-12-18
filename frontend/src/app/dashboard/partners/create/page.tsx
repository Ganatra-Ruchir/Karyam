'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createPartner, PartnerInput } from '@/lib/api/index';
import PartnerForm from '@/components/Forms/PartnerForm';
import { useToast } from '@/hooks/use-toast';
import { describeRequestError } from '@/lib/api/requestError';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { Handshake } from 'lucide-react';

export default function NewPartnerPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  const handleSubmit = async (data: PartnerInput) => {
    if (loading) return;
    try {
      setLoading(true);
      await createPartner(data);
      toast({ title: 'Partner created' });
      router.push('/dashboard/partners');
    } catch (error) {
      toast({ title: 'Could not create the partner', description: describeRequestError(error, 'Try again.'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <PageShell maxWidth="xl">
        <div className="space-y-6">
          <PageHeader
            title="Add New Partner"
            description="Create a new partner record"
            icon={Handshake}
            actions={
              <Button variant="outline" onClick={() => router.push('/dashboard/partners')}>
                Cancel
              </Button>
            }
          />

          <Card>
            <CardContent className="p-6">
              <PartnerForm
                onSubmit={handleSubmit}
                onCancel={() => router.push('/dashboard/partners')}
                isSubmitting={loading}
              />
            </CardContent>
          </Card>
        </div>
      </PageShell>
  );
}
