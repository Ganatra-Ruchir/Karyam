import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { CheckCircle, Circle, Plus, Briefcase } from 'lucide-react';
import { IconButton } from '@/components/ui/icon-button';
import { ColleaguePicker, type ComboboxOption } from '@/components/hr/ColleaguePicker';
import leaveAPI, { HandoverTask } from '@/lib/api/leaveAPI';
import { describeRequestError } from '@/lib/api/requestError';
import { toast } from '@/components/ui/use-toast';

interface HandoverTasksProps {
  leaveId: string;
  tasks: HandoverTask[];
  /** Only the leave's owner adds tasks; the owner and each assignee can tick theirs off. */
  canAdd: boolean;
  /** The viewer's own team member id, to let an assignee update their task. */
  viewerMemberId?: string | null;
  onTaskAdded: () => void;
}

export const HandoverTasks = ({ leaveId, tasks, canAdd, viewerMemberId, onTaskAdded }: HandoverTasksProps) => {
  const [task, setTask] = useState('');
  const [assignee, setAssignee] = useState<ComboboxOption | null>(null);
  const [loading, setLoading] = useState(false);
  const [updating, setUpdating] = useState<number | null>(null);

  const handleAdd = async () => {
    if (!task.trim() || !assignee) return;
    setLoading(true);
    try {
      await leaveAPI.addHandoverTask(leaveId, task.trim(), assignee.value);
      setTask('');
      setAssignee(null);
      onTaskAdded();
    } catch (error) {
      toast({ title: 'Task not added', description: describeRequestError(error, 'Failed to add the handover task'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const toggleStatus = async (taskIndex: number, currentStatus: HandoverTask['status']) => {
    setUpdating(taskIndex);
    try {
      await leaveAPI.updateHandoverTask(leaveId, taskIndex, currentStatus === 'pending' ? 'completed' : 'pending');
      onTaskAdded();
    } catch (error) {
      toast({ title: 'Task not updated', description: describeRequestError(error, 'Failed to update the task'), variant: 'destructive' });
    } finally {
      setUpdating(null);
    }
  };

  const mayToggle = (t: HandoverTask) => canAdd || (!!viewerMemberId && t.assignedTo?._id === viewerMemberId);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Briefcase className="h-5 w-5" />
          Handover Tasks ({tasks.length})
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          {tasks.map((t, idx) => (
            <div key={t._id ?? idx} className="flex items-center gap-3 p-3 border border-border rounded-lg">
              <IconButton
                className="flex-shrink-0 h-8 w-8"
                onClick={() => toggleStatus(idx, t.status)}
                disabled={!mayToggle(t) || updating === idx}
                label={t.status === 'completed' ? 'Mark as pending' : 'Mark as done'}
                icon={t.status === 'completed' ? (
                  <CheckCircle className="h-5 w-5 text-success" />
                ) : (
                  <Circle className="h-5 w-5 text-muted-foreground" />
                )}
              />
              <div className="flex-1">
                <p className={`text-sm ${t.status === 'completed' ? 'line-through text-muted-foreground' : 'text-foreground'}`}>{t.task}</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Assigned to: {t.assignedTo?.firstName} {t.assignedTo?.lastName}
                </p>
              </div>
              <Badge variant={t.status === 'completed' ? 'default' : 'secondary'}>{t.status}</Badge>
            </div>
          ))}
          {tasks.length === 0 && <p className="text-sm text-muted-foreground">No handover tasks yet.</p>}
        </div>
        {canAdd && (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={task}
              onChange={e => setTask(e.target.value)}
              placeholder="Task description"
              aria-label="Task description"
              className="flex-1"
              maxLength={500}
            />
            <ColleaguePicker
              className="sm:w-56"
              value={assignee}
              onChange={setAssignee}
              placeholder="Assign to"
              aria-label="Assign to"
            />
            <IconButton
              variant="default"
              label="Add task"
              icon={<Plus className="h-4 w-4" />}
              onClick={handleAdd}
              disabled={loading || !task.trim() || !assignee}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
};
