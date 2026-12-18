"use client";

import React, { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Calendar, CheckCircle2, Circle, Clock, Edit, Trash2, MessageSquare, FileText, User } from "lucide-react";
import api from "@/lib/api/client";
import { formatProjectEndDate, type Project } from "@/lib/api/projectsAPI";
import { formatDate, formatDateTime } from "@/lib/format";
import { toast } from "@/components/ui/use-toast";
import { describeRequestError } from "@/lib/api/requestError";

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

interface ProjectTimelineProps {
  project: Project;
  projectId: string;
}

export const ProjectTimeline: React.FC<ProjectTimelineProps> = ({ project, projectId }) => {
  const [timelineEvents, setTimelineEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchTimeline();
  }, [projectId]);

  const fetchTimeline = async () => {
    try {
      const response = await api.get(`/projects/${projectId}/timeline`);
      setTimelineEvents(response.data || []);
    } catch (error) {
      setTimelineEvents([]);
      toast({ title: "Could not load the timeline", description: describeRequestError(error, "Please try again."), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const getEventIcon = (eventType: string) => {
    switch (eventType) {
      case 'created':
        return <Circle className="h-5 w-5 text-blue-600" />;
      case 'completed':
        return <CheckCircle2 className="h-5 w-5 text-green-600" />;
      case 'status_changed':
        return <Edit className="h-5 w-5 text-orange-600" />;
      case 'assigned':
        return <User className="h-5 w-5 text-purple-600" />;
      case 'updated':
        return <Edit className="h-5 w-5 text-muted-foreground" />;
      case 'deleted':
        return <Trash2 className="h-5 w-5 text-red-600" />;
      case 'comment_added':
        return <MessageSquare className="h-5 w-5 text-indigo-600" />;
      default:
        return <FileText className="h-5 w-5 text-muted-foreground" />;
    }
  };

  const getEventColor = (eventType: string) => {
    switch (eventType) {
      case 'created':
        return 'bg-blue-100 border-blue-200';
      case 'completed':
        return 'bg-green-100 border-green-200';
      case 'status_changed':
        return 'bg-orange-100 border-orange-200';
      case 'assigned':
        return 'bg-purple-100 border-purple-200';
      case 'updated':
        return 'bg-muted border-border';
      case 'deleted':
        return 'bg-red-100 border-red-200';
      case 'comment_added':
        return 'bg-indigo-100 border-indigo-200';
      default:
        return 'bg-muted border-border';
    }
  };

  // An ongoing project has no end date, so there is no proportion of elapsed
  // time to report — the bar stays empty rather than dividing by NaN.
  const calculateProgress = () => {
    if (!project.endDate) return 0;
    const start = new Date(project.startDate).getTime();
    const end = new Date(project.endDate).getTime();
    if (!(end > start)) return 0;
    const now = Date.now();
    return Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100));
  };

  const timeProgress = calculateProgress();

  if (loading) {
    return (
      <Card>
        <CardContent className="p-6">
          <div className="flex items-center justify-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
            <span className="ml-3">Loading timeline...</span>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Project Timeline ({timelineEvents.length} events)</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-2">
          <div className="flex justify-between text-sm">
            <span className="flex items-center gap-2">
              <Calendar className="h-4 w-4" />
              {formatDate(project.startDate)}
            </span>
            <span className="text-muted-foreground">
              {project.endDate ? `${Math.round(timeProgress)}% time elapsed` : 'In progress'}
            </span>
            <span className="flex items-center gap-2">
              <Calendar className="h-4 w-4" />
              {formatProjectEndDate(project)}
            </span>
          </div>
          <div className="w-full bg-muted rounded-full h-3">
            <div 
              className="bg-blue-600 h-3 rounded-full transition-all" 
              style={{ width: `${timeProgress}%` }}
            />
          </div>
        </div>

        {timelineEvents.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            <FileText className="h-12 w-12 mx-auto mb-3 opacity-50" />
            <p>No timeline events yet</p>
          </div>
        ) : (
          <div className="relative">
            <div className="absolute left-6 top-0 bottom-0 w-0.5 bg-border" />
            
            <div className="space-y-4">
              {timelineEvents.map((event, index) => (
                <div key={event._id} className="relative flex gap-4">
                  <div className={`flex-shrink-0 w-12 h-12 rounded-full flex items-center justify-center z-10 border-2 ${getEventColor(event.eventType)}`}>
                    {getEventIcon(event.eventType)}
                  </div>
                  <div className="flex-1 pb-4">
                    <div className="border rounded-lg p-4 hover:shadow-md transition-shadow bg-card">
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-1">
                            <h4 className="font-semibold">{event.title}</h4>
                            <Badge variant="outline" className="text-xs capitalize">
                              {event.eventType.replace('_', ' ')}
                            </Badge>
                          </div>
                          <p className="text-sm text-muted-foreground mb-2">{event.description}</p>
                          
                          {event.metadata && (event.metadata.oldValue || event.metadata.newValue) && (
                            <div className="text-xs bg-muted p-2 rounded border">
                              {event.metadata.field && (
                                <span className="font-medium">{event.metadata.field}: </span>
                              )}
                              {event.metadata.oldValue && (
                                <span className="text-error">{event.metadata.oldValue}</span>
                              )}
                              {event.metadata.oldValue && event.metadata.newValue && (
                                <span className="mx-1">→</span>
                              )}
                              {event.metadata.newValue && (
                                <span className="text-success">{event.metadata.newValue}</span>
                              )}
                            </div>
                          )}
                          
                          <div className="flex items-center gap-4 text-xs text-muted-foreground mt-2">
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {formatDateTime(event.createdAt)}
                            </span>
                            {event.user && (
                              <span className="flex items-center gap-1">
                                <User className="h-3 w-3" />
                                {event.user.firstName} {event.user.lastName}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
