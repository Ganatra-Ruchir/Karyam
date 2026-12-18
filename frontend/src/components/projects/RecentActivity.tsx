"use client";

import React, { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  CheckCircle,
  FileText,
  MessageSquare,
  Edit,
  Trash2,
  Clock,
  User,
  Circle
} from "lucide-react";
import api from "@/lib/api/client";
import { useRealtime } from "@/hooks/useRealtime";
import { ErrorState } from "@/components/ui/error-state";
import { formatRelative } from "@/lib/format";

interface TimelineEvent {
  _id: string;
  entityType: 'project' | 'task';
  entityId: string;
  eventType: 'created' | 'updated' | 'status_changed' | 'assigned' | 'completed' | 'deleted' | 'comment_added';
  title: string;
  description: string;
  user: {
    _id: string;
    firstName: string;
    lastName: string;
  };
  metadata?: {
    oldValue?: any;
    newValue?: any;
    field?: string;
  };
  createdAt: string;
}

interface RecentActivityProps {
  projectId?: string;
  limit?: number;
}

export const RecentActivity: React.FC<RecentActivityProps> = ({ projectId, limit = 10 }) => {
  const [activities, setActivities] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const fetchActivities = async () => {
    setLoadError(null);
    try {
      let response;
      if (projectId) {
        // Fetch timeline for specific project
        response = await api.get(`/projects/${projectId}/timeline`);
      } else {
        // Fetch all timeline events (you may need to create this endpoint)
        // For now, we'll fetch from projects endpoint
        const projectsResponse = await api.get('/projects', { params: { limit: 100 } });
        const projects = projectsResponse.data?.data || [];
        
        // Fetch timeline for all projects and combine
        const timelinePromises = projects.slice(0, 10).map((p: any) => 
          api.get(`/projects/${p._id}/timeline`).catch(() => ({ data: [] }))
        );
        const timelines = await Promise.all(timelinePromises);
        const allEvents = timelines.flatMap(t => t.data || []);
        response = { data: allEvents };
      }
      
      const events = (response.data || [])
        .sort((a: TimelineEvent, b: TimelineEvent) => 
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        )
        .slice(0, limit);
      
      setActivities(events);
    } catch (error) {
      setActivities([]);
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchActivities();
  }, [projectId, limit]);

  useRealtime({
    events: {
      'task:created': fetchActivities,
      'task:updated': fetchActivities,
      'project:updated': fetchActivities,
      'project:created': fetchActivities,
    },
    pollingFn: fetchActivities
  });

  const getIcon = (eventType: string) => {
    switch (eventType) {
      case 'created':
        return <Circle className="h-4 w-4 text-blue-600" />;
      case 'completed':
        return <CheckCircle className="h-4 w-4 text-green-600" />;
      case 'status_changed':
        return <Edit className="h-4 w-4 text-orange-600" />;
      case 'assigned':
        return <User className="h-4 w-4 text-purple-600" />;
      case 'updated':
        return <Edit className="h-4 w-4 text-muted-foreground" />;
      case 'deleted':
        return <Trash2 className="h-4 w-4 text-red-600" />;
      case 'comment_added':
        return <MessageSquare className="h-4 w-4 text-indigo-600" />;
      default:
        return <FileText className="h-4 w-4 text-muted-foreground" />;
    }
  };

  const getEventColor = (eventType: string) => {
    switch (eventType) {
      case 'created':
        return 'text-blue-600';
      case 'completed':
        return 'text-green-600';
      case 'status_changed':
        return 'text-orange-600';
      case 'assigned':
        return 'text-purple-600';
      case 'updated':
        return 'text-muted-foreground';
      case 'deleted':
        return 'text-red-600';
      case 'comment_added':
        return 'text-indigo-600';
      default:
        return 'text-muted-foreground';
    }
  };


  if (loading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Recent Activity</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="flex gap-3 animate-pulse">
                <div className="w-8 h-8 bg-muted rounded-full" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 bg-muted rounded w-3/4" />
                  <div className="h-3 bg-muted rounded w-1/2" />
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm flex items-center gap-2">
          <Clock className="h-4 w-4" />
          Recent Activity
        </CardTitle>
      </CardHeader>
      <CardContent>
        {loadError ? (
          <ErrorState compact error={loadError} fallback="Could not load recent activity" onRetry={fetchActivities} />
        ) : activities.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            <Clock className="h-12 w-12 mx-auto mb-3 opacity-50" />
            <p className="text-sm">No recent activity</p>
          </div>
        ) : (
          <div className="space-y-4">
            {activities.map((activity) => (
              <div key={activity._id} className="flex gap-3 items-start group hover:bg-accent/50 p-2 rounded-lg transition-colors">
                <Avatar className="h-8 w-8 border">
                  <AvatarFallback className="text-xs bg-primary/10">
                    {(activity.user?.firstName || '?')[0]}{(activity.user?.lastName || '')[0]}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <div className="flex items-start gap-2">
                    {getIcon(activity.eventType)}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm">
                        <span className="font-medium">
                          {activity.user?.firstName} {activity.user?.lastName}
                        </span>
                        {' '}
                        <span className={`font-medium ${getEventColor(activity.eventType)}`}>
                          {activity.title}
                        </span>
                      </p>
                      <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                        {activity.description}
                      </p>
                      {activity.metadata && (activity.metadata.oldValue || activity.metadata.newValue) && (
                        <div className="text-xs bg-muted p-1.5 rounded mt-1 border">
                          {activity.metadata.field && (
                            <span className="font-medium">{activity.metadata.field}: </span>
                          )}
                          {activity.metadata.oldValue && (
                            <span className="text-red-600 dark:text-red-400">{activity.metadata.oldValue}</span>
                          )}
                          {activity.metadata.oldValue && activity.metadata.newValue && (
                            <span className="mx-1">→</span>
                          )}
                          {activity.metadata.newValue && (
                            <span className="text-green-600 dark:text-green-400">{activity.metadata.newValue}</span>
                          )}
                        </div>
                      )}
                      <div className="flex items-center gap-2 mt-1">
                        <p className="text-xs text-muted-foreground">{formatRelative(activity.createdAt)}</p>
                        <Badge variant="outline" className="text-xs capitalize">
                          {activity.entityType}
                        </Badge>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default RecentActivity;
