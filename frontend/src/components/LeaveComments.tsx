import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { MessageSquare, Send } from 'lucide-react';
import { formatDateTime } from '@/lib/utils/dateUtils';
import leaveAPI, { LeaveComment, PersonRef } from '@/lib/api/leaveAPI';
import { describeRequestError } from '@/lib/api/requestError';
import { toast } from '@/components/ui/use-toast';

interface CommentsProps {
  leaveId: string;
  comments: LeaveComment[];
  /** Team members who can be @mentioned (the people involved in the leave). */
  mentionable?: PersonRef[];
  onCommentAdded: () => void;
}

export const LeaveComments = ({ leaveId, comments, mentionable = [], onCommentAdded }: CommentsProps) => {
  const [text, setText] = useState('');
  const [mentions, setMentions] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);

  const toggleMention = (id: string) =>
    setMentions(prev => (prev.includes(id) ? prev.filter(m => m !== id) : [...prev, id]));

  const handleSubmit = async () => {
    if (!text.trim()) return;
    setLoading(true);
    try {
      await leaveAPI.addComment(leaveId, text.trim(), mentions);
      setText('');
      setMentions([]);
      onCommentAdded();
    } catch (error) {
      // The text stays in the box: it is only cleared once the comment is saved.
      toast({ title: 'Comment not posted', description: describeRequestError(error, 'Your comment has been kept. Please try again'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageSquare className="h-5 w-5" />
          Discussion ({comments.length})
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-3 max-h-96 overflow-y-auto">
          {comments.map(comment => (
            <div key={comment._id} className="flex gap-3 p-3 bg-muted rounded-lg">
              <Avatar className="h-8 w-8">
                <div className="bg-primary text-primary-foreground flex items-center justify-center h-full text-sm">
                  {comment.user?.firstName?.[0] ?? '?'}
                </div>
              </Avatar>
              <div className="flex-1">
                <div className="flex items-center gap-2 mb-1">
                  <span className="font-semibold text-sm text-foreground">{comment.user?.firstName} {comment.user?.lastName}</span>
                  <span className="text-xs text-muted-foreground">{formatDateTime(comment.createdAt)}</span>
                </div>
                <p className="text-sm text-foreground whitespace-pre-wrap">{comment.text}</p>
                {comment.mentions?.length > 0 && (
                  <div className="flex gap-1 mt-2 flex-wrap">
                    {comment.mentions.map(m => (
                      <Badge key={m._id} variant="secondary" className="text-xs">@{m.firstName}</Badge>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
        {mentionable.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">Mention:</span>
            {mentionable.map(person => (
              <Button
                key={person._id}
                type="button"
                size="sm"
                variant={mentions.includes(person._id) ? 'default' : 'outline'}
                className="h-7 px-2 text-xs"
                onClick={() => toggleMention(person._id)}
                aria-pressed={mentions.includes(person._id)}
              >
                @{person.firstName} {person.lastName}
              </Button>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          <Textarea
            value={text}
            onChange={e => setText(e.target.value)}
            placeholder="Add a comment..."
            aria-label="Comment"
            rows={2}
            maxLength={1000}
          />
          <Button onClick={handleSubmit} disabled={loading || !text.trim()} aria-label="Post comment">
            <Send className="h-4 w-4" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};
