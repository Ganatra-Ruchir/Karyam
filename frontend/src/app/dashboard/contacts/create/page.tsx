'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import ContactForm from '@/components/Forms/ContactForm';
import { createContact, Contact } from '@/lib/api/index';
import { describeRequestError } from '@/lib/api/requestError';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { ArrowLeft, UserPlus, CheckCircle2, Users, TrendingUp } from 'lucide-react';
import { useToast } from '@/components/ui/use-toast';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';

export default function NewContactPage() {
  const router = useRouter();
  const { toast } = useToast();
  const [isLoading, setIsLoading] = useState(false);
  const [savedCount, setSavedCount] = useState(0);
  const [formProgress, setFormProgress] = useState(0);

  const handleSubmit = async (data: Contact) => {
    try {
      setIsLoading(true);
      await createContact(data);
      setSavedCount(prev => prev + 1);
      toast({
        title: 'Success',
        description: 'Contact created successfully',
      });
      
      // Check if this was a "Save & Add Another" action
      const isSaveAndNew = data.notes?.includes('Save & Add Another');
      if (!isSaveAndNew) {
        router.push('/dashboard/contacts');
      }
    } catch (err) {
      toast({
        title: 'Error',
        description: describeRequestError(err, 'Failed to create contact. Please try again.'),
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  };

  React.useEffect(() => {
    // Calculate form progress based on filled fields
    const calculateProgress = () => {
      const fields = document.querySelectorAll('input[type="text"], input[type="email"], input[type="tel"], textarea');
      const filled = Array.from(fields).filter((field) => (field as HTMLInputElement | HTMLTextAreaElement).value.trim() !== '').length;
      const total = fields.length;
      setFormProgress(Math.round((filled / total) * 100));
    };
    
    const interval = setInterval(calculateProgress, 500);
    return () => clearInterval(interval);
  }, []);

  return (
    <PageShell maxWidth="xl">
      <div className="space-y-6">
        <PageHeader
          title="Add New Contact"
          description="Create a new contact in your directory"
          icon={UserPlus}
          breadcrumb={
            <Button variant="ghost" size="sm" onClick={() => router.back()} className="-ml-2">
              <ArrowLeft className="h-4 w-4 mr-1" aria-hidden="true" />
              Back
            </Button>
          }
        />

        {/* Stats Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card className="border-l-4 border-l-info">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Form Progress</p>
                  <p className="text-2xl font-bold mt-1">{formProgress}%</p>
                </div>
                <div className="bg-info-subtle p-3 rounded-lg">
                  <CheckCircle2 className="h-6 w-6 text-info" />
                </div>
              </div>
              <Progress value={formProgress} className="mt-3" />
            </CardContent>
          </Card>
          <Card className="border-l-4 border-l-success">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Saved This Session</p>
                  <p className="text-2xl font-bold mt-1">{savedCount}</p>
                </div>
                <div className="bg-success-subtle p-3 rounded-lg">
                  <Users className="h-6 w-6 text-success" />
                </div>
              </div>
            </CardContent>
          </Card>
          <Card className="border-l-4 border-l-primary">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Quick Add Mode</p>
                  <p className="text-sm font-medium mt-1">Save & continue adding</p>
                </div>
                <div className="bg-primary/10 p-3 rounded-lg">
                  <TrendingUp className="h-6 w-6 text-primary" />
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <Card className="shadow-sm">
          <CardHeader className="border-b bg-muted/50">
            <CardTitle className="text-lg">Contact Information</CardTitle>
          </CardHeader>
          <CardContent className="pt-6">
            <ContactForm onSubmit={handleSubmit} isLoading={isLoading} />
          </CardContent>
        </Card>
      </div>
      </PageShell>
  );
}