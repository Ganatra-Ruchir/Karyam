'use client';

import React, { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { getContact, deleteContact, type Contact } from '@/lib/api/index';
import { contactStatusOf } from '@/lib/api/contactsAPI';
import { describeRequestError } from '@/lib/api/requestError';
import { ConfirmActionDialog } from '@/components/shared/ActionDialogs';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { useIsRoot } from '@/hooks/useIsRoot';
import { FiEdit2, FiTrash2, FiArrowLeft, FiPhone, FiMail, FiMapPin, FiBriefcase, FiTag } from 'react-icons/fi';
import { UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';

export default function ContactDetailPage() {
  const [contact, setContact] = useState<Contact | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const params = useParams() as { id: string };
  const router = useRouter();
  const contactId = params.id;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const isRoot = useIsRoot();
  const ownsOpenProposal = !!contact && !!user?._id && String(contact.createdBy) === String(user._id)
    && contactStatusOf(contact) !== 'approved';
  const canEdit = isRoot || hasPermission('update_contact') || ownsOpenProposal;
  const canDelete = isRoot || hasPermission('delete_contact') || ownsOpenProposal;

  useEffect(() => {
    const fetchContact = async () => {
      try {
        setIsLoading(true);
        const data = await getContact(contactId);
        setContact(data);
        setError(null);
      } catch (err) {
        setError(describeRequestError(err, 'Failed to load contact details. Please try again.'));
      } finally {
        setIsLoading(false);
      }
    };

    if (contactId) {
      fetchContact();
    }
  }, [contactId]);

  const handleDelete = async () => {
    try {
      await deleteContact(contactId);
      router.push('/dashboard/contacts');
      return true;
    } catch (err) {
      setError(describeRequestError(err, 'Failed to delete contact. Please try again.'));
      return true;
    }
  };

  if (isLoading) {
    return (
      <PageShell maxWidth="md">
        <div className="flex justify-center items-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-primary"></div>
        </div>
      </PageShell>
    );
  }

  if (error || !contact) {
    return (
      <>
        <PageShell maxWidth="md">
          <div className="bg-error-subtle border border-error text-error px-4 py-3 rounded relative">
            {error || 'Contact not found'}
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
      </>
    );
  }

  return (
    <>
      <PageShell maxWidth="md">
        <div className="space-y-6">
          <PageHeader
            title={contact.name}
            description={
              contact.company
                ? `${contact.position ? `${contact.position} at ` : ''}${contact.company}`
                : undefined
            }
            icon={UserRound}
            breadcrumb={
              <button
                onClick={() => router.push('/dashboard/contacts')}
                className="flex items-center text-sm text-muted-foreground hover:text-foreground"
              >
                <FiArrowLeft className="mr-1" /> Back to Contacts
              </button>
            }
            actions={
              <>
                {canEdit && <Button
                  variant="outline"
                  size="icon"
                  onClick={() => router.push(`/dashboard/contacts/${contactId}/edit`)}
                  title="Edit Contact"
                  aria-label="Edit Contact"
                >
                  <FiEdit2 aria-hidden="true" />
                </Button>}
                {canDelete && <Button
                  variant="outline"
                  size="icon"
                  className="text-destructive hover:text-destructive"
                  onClick={() => setConfirmDelete(true)}
                  title="Delete Contact"
                  aria-label="Delete Contact"
                >
                  <FiTrash2 aria-hidden="true" />
                </Button>}
              </>
            }
          />

          <Card>
            <CardContent className="p-6 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-4">
                  <div className="flex items-start">
                    <FiPhone className="text-muted-foreground mr-3 mt-1" />
                    <div>
                      <p className="text-sm text-muted-foreground font-medium">Phone</p>
                      <a href={`tel:${contact.phone}`} className="text-primary hover:underline">
                        {contact.phone}
                      </a>
                    </div>
                  </div>

                  {contact.email && (
                    <div className="flex items-start">
                      <FiMail className="text-muted-foreground mr-3 mt-1" />
                      <div>
                        <p className="text-sm text-muted-foreground font-medium">Email</p>
                        <a href={`mailto:${contact.email}`} className="text-primary hover:underline break-all">
                          {contact.email}
                        </a>
                      </div>
                    </div>
                  )}

                  {contact.company && (
                    <div className="flex items-start">
                      <FiBriefcase className="text-muted-foreground mr-3 mt-1" />
                      <div>
                        <p className="text-sm text-muted-foreground font-medium">Company</p>
                        <p>{contact.company}</p>
                        {contact.position && (
                          <p className="text-muted-foreground text-sm">{contact.position}</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-4">
                  {contact.address && (
                    <div className="flex items-start">
                      <FiMapPin className="text-muted-foreground mr-3 mt-1" />
                      <div>
                        <p className="text-sm text-muted-foreground font-medium">Address</p>
                        <p>{contact.address}</p>
                      </div>
                    </div>
                  )}

                  {contact.tags && contact.tags.length > 0 && (
                    <div className="flex items-start">
                      <FiTag className="text-muted-foreground mr-3 mt-1" />
                      <div>
                        <p className="text-sm text-muted-foreground font-medium">Tags</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {contact.tags.map((tag: string) => (
                            <span key={tag} className="bg-muted text-foreground text-xs px-2 py-1 rounded">
                              {tag}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {contact.notes && (
                <div>
                  <p className="text-sm text-muted-foreground font-medium mb-2">Notes</p>
                  <div className="bg-muted p-4 rounded-md">
                    <p className="whitespace-pre-line">{contact.notes}</p>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </PageShell>
      <ConfirmActionDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this contact?"
        description="This cannot be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={handleDelete}
      />
    </>
  );
}