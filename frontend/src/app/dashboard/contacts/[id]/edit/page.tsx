'use client';

import React, { useState, useEffect } from 'react';
import { describeRequestError } from '@/lib/api/requestError';
import { useParams, useRouter } from 'next/navigation';
import ContactForm from '@/components/Forms/ContactForm';
import { getContact, updateContact, Contact } from '@/lib/api/index';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { UserRound } from 'lucide-react';

export default function EditContactPage() {
  const [contact, setContact] = useState<Contact | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isFetching, setIsFetching] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const params = useParams();
  const router = useRouter();
  const contactId = params?.id as string;

  useEffect(() => {
    const fetchContact = async () => {
      try {
        setIsFetching(true);
        const data = await getContact(contactId);
        setContact(data);
        setError(null);
      } catch (err) {
        setError(describeRequestError(err, 'Failed to load contact details. Please try again.'));
      } finally {
        setIsFetching(false);
      }
    };

    if (contactId) {
      fetchContact();
    }
  }, [contactId]);

  const handleSubmit = async (data: Contact) => {
    try {
      setIsLoading(true);
      await updateContact(contactId, data);
      setError(null);
    } catch (err) {
      setError(describeRequestError(err, 'Failed to update contact. Please try again.'));
      throw err; // Rethrow to prevent navigation in the form component
    } finally {
      setIsLoading(false);
    }
  };

  if (isFetching) {
    return (
      <PageShell maxWidth="md">
        <div className="flex justify-center items-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-primary"></div>
        </div>
      </PageShell>
    );
  }

  if (error && !contact) {
    return (
      <PageShell maxWidth="md">
        <div className="bg-error-subtle border border-error text-error px-4 py-3 rounded relative">
          {error}
          <div className="mt-3">
            <button
              onClick={() => router.push('/dashboard/contacts')}
              className="text-info hover:underline"
            >
              Back to Contacts
            </button>
          </div>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell maxWidth="md">
      <div className="space-y-6">
        <PageHeader
          title="Edit Contact"
          description="Update contact information"
          icon={UserRound}
        />

        {error && (
          <div className="bg-error-subtle border border-error text-error px-4 py-3 rounded relative">
            {error}
          </div>
        )}

        <Card>
          <CardContent className="pt-6">
            {contact && (
              <ContactForm
                initialData={contact}
                onSubmit={handleSubmit}
                isLoading={isLoading}
              />
            )}
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
