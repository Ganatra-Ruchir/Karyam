'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from '@/components/ui/use-toast';
import { Check, Loader2, Sparkles } from 'lucide-react';
import api from '@/lib/api/client';
import { getErrorMessage } from '@/lib/errorHandler';

/**
 * Starting bundles for the roles the organisation needs.
 *
 * Roles here are documents rather than code, which is flexible — and is also
 * why every account looked alike: with no bundles defined, everyone ended up
 * granted much the same set, so Manager, Data Analyst and Finance had no
 * distinct view of the product. Applying a template creates an ordinary role
 * that can then be edited like any other, so nobody is stuck with our reading
 * of what a Finance person does.
 */

interface RoleTemplate {
  name: string;
  description: string;
  rationale: string;
  permissions: string[];
  alreadyExists: boolean;
}

export default function RoleTemplates({ onApplied }: { onApplied?: () => void }) {
  const [templates, setTemplates] = useState<RoleTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/rbac/roles/templates');
      setTemplates(data?.data ?? []);
    } catch (error: unknown) {
      // Only holders of manage_roles can read these; for anyone else the panel
      // simply does not appear rather than showing an error they cannot act on.
      setTemplates([]);
      if ((error as { response?: { status?: number } })?.response?.status !== 403) {
        toast({ title: 'Could not load the standard roles', description: getErrorMessage(error, 'Please try again.'), variant: 'destructive' });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const apply = async (name: string) => {
    setApplying(name);
    try {
      await api.post('/rbac/roles/templates/apply', { template: name });
      toast({
        title: `${name} role created`,
        description: 'Edit its permissions like any other role, then assign it to people.',
      });
      await load();
      onApplied?.();
    } catch (error: unknown) {
      toast({
        title: `Could not create the ${name} role`,
        description: getErrorMessage(error, 'Please try again.'),
        variant: 'destructive',
      });
    } finally {
      setApplying(null);
    }
  };

  if (loading || templates.length === 0) return null;

  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle className="text-lg flex items-center gap-2">
          <Sparkles className="h-5 w-5" />
          Standard roles
        </CardTitle>
        <CardDescription>
          Starting bundles for the common functions. Each creates an ordinary role you can then edit.
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-6">
        <div className="grid gap-4 md:grid-cols-3">
          {templates.map((template) => (
            <div key={template.name} className="rounded-lg border p-4 flex flex-col gap-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium">{template.name}</p>
                  {template.alreadyExists && (
                    <Badge variant="secondary" className="gap-1 text-[10px]">
                      <Check className="h-3 w-3" />
                      Created
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground mt-1">{template.description}</p>
              </div>

              <p className="text-[11px] text-muted-foreground italic">{template.rationale}</p>

              <button
                type="button"
                className="text-xs text-primary text-left hover:underline"
                aria-expanded={expanded === template.name}
                onClick={() => setExpanded(expanded === template.name ? null : template.name)}
              >
                {expanded === template.name ? 'Hide' : 'Show'} {template.permissions.length} permissions
              </button>

              {expanded === template.name && (
                <div className="flex flex-wrap gap-1">
                  {template.permissions.map((permission) => (
                    <Badge key={permission} variant="outline" className="text-[10px] font-normal">
                      {permission}
                    </Badge>
                  ))}
                </div>
              )}

              <Button
                size="sm"
                variant={template.alreadyExists ? 'outline' : 'default'}
                disabled={template.alreadyExists || applying === template.name}
                onClick={() => apply(template.name)}
                className="mt-auto gap-2"
              >
                {applying === template.name && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                {template.alreadyExists ? 'Already created' : `Create ${template.name} role`}
              </Button>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
