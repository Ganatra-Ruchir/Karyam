import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Mail } from 'lucide-react';
import leaveAPI from '@/lib/api/leaveAPI';
import { describeRequestError } from '@/lib/api/requestError';
import { toast } from '@/components/ui/use-toast';

interface OutOfOfficeProps {
  leaveId: string;
  initialData?: {
    enabled: boolean;
    message: string;
    autoReply: boolean;
  };
  /** Only the leave's owner sets their out-of-office; everyone else sees it read-only. */
  canEdit: boolean;
}

export const OutOfOfficeSetup = ({ leaveId, initialData, canEdit }: OutOfOfficeProps) => {
  const [enabled, setEnabled] = useState(initialData?.enabled || false);
  const [message, setMessage] = useState(initialData?.message || '');
  const [autoReply, setAutoReply] = useState(initialData?.autoReply || false);
  const [loading, setLoading] = useState(false);

  const handleSave = async () => {
    setLoading(true);
    try {
      await leaveAPI.setOutOfOffice(leaveId, { enabled, message: message.trim(), autoReply });
      toast({ title: 'Saved', description: 'Out-of-office settings saved' });
    } catch (error) {
      toast({ title: 'Not saved', description: describeRequestError(error, 'Failed to save the settings'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Mail className="h-5 w-5" />
          Out of Office
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between">
          <Label htmlFor={`ooo-enabled-${leaveId}`}>Enable out of office</Label>
          <Switch id={`ooo-enabled-${leaveId}`} checked={enabled} onCheckedChange={setEnabled} disabled={!canEdit} />
        </div>

        {enabled && (
          <>
            <div className="space-y-2">
              <Label htmlFor={`ooo-message-${leaveId}`}>Auto-reply message</Label>
              <Textarea
                id={`ooo-message-${leaveId}`}
                value={message}
                onChange={e => setMessage(e.target.value)}
                placeholder="I am away and will respond when I return..."
                rows={4}
                maxLength={1000}
                disabled={!canEdit}
              />
            </div>

            <div className="flex items-center justify-between">
              <Label htmlFor={`ooo-auto-${leaveId}`}>Send automatic replies</Label>
              <Switch id={`ooo-auto-${leaveId}`} checked={autoReply} onCheckedChange={setAutoReply} disabled={!canEdit} />
            </div>
          </>
        )}

        {canEdit && (
          <Button onClick={handleSave} disabled={loading} className="w-full">
            {loading ? 'Saving…' : 'Save Settings'}
          </Button>
        )}
      </CardContent>
    </Card>
  );
};
