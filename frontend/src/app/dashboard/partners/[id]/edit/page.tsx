'use client';

import { useState, useEffect, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { partnersAPI, Partner, PartnerInput } from '@/lib/api/index';
import { useToast } from '@/hooks/use-toast';
import { describeRequestError } from '@/lib/api/requestError';
import ProtectedRoute from '@/components/ProtectedRoute';
import PartnerForm from '@/components/Forms/PartnerForm';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { ArrowLeft, Handshake } from 'lucide-react';
import Link from 'next/link';

export default function EditPartnerPage() {
  const params = useParams();
  const router = useRouter();
  const id = params?.id as string;
  const [partner, setPartner] = useState<Partner | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const { toast } = useToast();

  const fetchPartner = useCallback(async () => {
    try {
      const data = await partnersAPI.getById(id);
      setPartner(data);
    } catch (err) {
      toast({ title: 'Could not load the partner', description: describeRequestError(err, 'Try again.'), variant: 'destructive' });
      router.push('/dashboard/partners');
    } finally {
      setLoading(false);
    }
  }, [id, router, toast]);

  useEffect(() => {
    if (id) void fetchPartner();
  }, [id, fetchPartner]);

  const handleSubmit = async (formData: PartnerInput) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await partnersAPI.update(id, formData);
      toast({ title: 'Partner updated' });
      router.push(`/dashboard/partners/${id}`);
    } catch (err) {
      toast({ title: 'Could not update the partner', description: describeRequestError(err, 'Try again.'), variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = () => {
    router.push(`/dashboard/partners/${id}`);
  };

  if (loading) {
    return (
      <PageShell maxWidth="xl">
        <div className="animate-pulse space-y-4">
          <div className="h-8 bg-muted rounded w-1/4"></div>
          <div className="h-64 bg-muted rounded"></div>
        </div>
      </PageShell>
    );
  }

  return (
    <ProtectedRoute>
        <PageShell maxWidth="xl">
          <div className="space-y-6">
            <PageHeader
              title="Edit Partner"
              description="Update partner information"
              icon={Handshake}
              breadcrumb={
                <Link href={`/dashboard/partners/${id}`} className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
                  <ArrowLeft className="h-4 w-4 mr-1" aria-hidden="true" />
                  Back to Partner
                </Link>
              }
            />

            <Card>
              <CardContent className="pt-6">
                {partner && (
                  <PartnerForm
                    initialData={partner}
                    onSubmit={handleSubmit}
                    onCancel={handleCancel}
                    isSubmitting={submitting}
                  />
                )}
              </CardContent>
            </Card>
          </div>
        </PageShell>
    </ProtectedRoute>
  );
}
