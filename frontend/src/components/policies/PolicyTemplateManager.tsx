"use client";

import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { FileText, Plus, Trash2, Edit, Copy } from 'lucide-react';
import { IconButton } from '@/components/ui/icon-button';
import { SubmitButton } from '@/components/ui/submit-button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { formatDate } from '@/lib/format';
import { useToast } from '@/hooks/use-toast';
import api from '@/lib/api';
import { describeRequestError } from '@/lib/api/requestError';

export default function PolicyTemplateManager() {
  const [templates, setTemplates] = useState([]);
  const [categories, setCategories] = useState([]);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<any>(null);
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    category: '',
    content: '',
    defaultAcknowledgmentType: 'optional',
    defaultGracePeriodDays: '',
    tags: ''
  });
  const { toast } = useToast();
  const confirm = useConfirm();

  useEffect(() => {
    fetchTemplates();
    fetchCategories();
  }, []);

  const fetchTemplates = async () => {
    try {
      const response = await api.get('/policy-templates');
      setTemplates(response.data);
    } catch (error) {
      toast({ title: describeRequestError(error, 'Templates could not be loaded.'), variant: 'destructive' });
    }
  };

  const fetchCategories = async () => {
    try {
      const response = await api.get('/policy-categories');
      setCategories(response.data);
    } catch (error) {
      toast({ title: describeRequestError(error, 'Categories could not be loaded.'), variant: 'destructive' });
    }
  };

  const handleSubmit = async () => {
    if (!formData.name.trim() || !formData.category) {
      toast({ title: 'Please fill required fields', variant: 'destructive' });
      return;
    }

    if (saving) return;
    setSaving(true);
    try {
      const payload = {
        ...formData,
        tags: formData.tags.split(',').map(t => t.trim()).filter(t => t),
        defaultGracePeriodDays: formData.defaultGracePeriodDays ? parseInt(formData.defaultGracePeriodDays) : undefined
      };

      if (editingTemplate) {
        await api.put(`/policy-templates/${editingTemplate._id}`, payload);
        toast({ title: 'Template updated successfully' });
      } else {
        await api.post('/policy-templates', payload);
        toast({ title: 'Template created successfully' });
      }

      setIsDialogOpen(false);
      setEditingTemplate(null);
      resetForm();
      fetchTemplates();
    } catch (error) {
      toast({
        title: describeRequestError(error, 'Error saving template'),
        variant: 'destructive'
      });
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (template: any) => {
    setEditingTemplate(template);
    setFormData({
      name: template.name,
      description: template.description,
      category: template.category,
      content: template.content,
      defaultAcknowledgmentType: template.defaultAcknowledgmentType,
      defaultGracePeriodDays: template.defaultGracePeriodDays?.toString() || '',
      tags: template.tags?.join(', ') || ''
    });
    setIsDialogOpen(true);
  };

  // Failures surface inside the dialog, which stays open so the person can retry or cancel.
  const handleDelete = (template: { _id: string; name: string }) =>
    confirm({
      title: `Delete "${template.name}"?`,
      description: 'This action cannot be undone.',
      confirmLabel: 'Delete',
      destructive: true,
      onConfirm: async () => {
        await api.delete(`/policy-templates/${template._id}`);
        toast({ title: 'Template deleted successfully' });
        fetchTemplates();
      },
    });

  const handleDuplicate = (template: any) => {
    setFormData({
      name: `${template.name} (Copy)`,
      description: template.description,
      category: template.category,
      content: template.content,
      defaultAcknowledgmentType: template.defaultAcknowledgmentType,
      defaultGracePeriodDays: template.defaultGracePeriodDays?.toString() || '',
      tags: template.tags?.join(', ') || ''
    });
    setIsDialogOpen(true);
  };

  const resetForm = () => {
    setFormData({
      name: '',
      description: '',
      category: '',
      content: '',
      defaultAcknowledgmentType: 'optional',
      defaultGracePeriodDays: '',
      tags: ''
    });
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2">
          <FileText className="h-5 w-5" />
          Policy Templates
        </CardTitle>
        <Dialog open={isDialogOpen} onOpenChange={(open) => {
          setIsDialogOpen(open);
          if (!open) {
            setEditingTemplate(null);
            resetForm();
          }
        }}>
          <DialogTrigger asChild>
            <Button>
              <Plus className="h-4 w-4 mr-2" />
              Create Template
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editingTemplate ? 'Edit Template' : 'Create New Template'}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <Label htmlFor="template-name">Template Name *</Label>
                <Input
                  id="template-name"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="e.g., Remote Work Policy Template"
                />
              </div>

              <div>
                <Label htmlFor="template-description">Description *</Label>
                <Textarea
                  id="template-description"
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="Describe this template..."
                  rows={2}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="template-category">Category *</Label>
                  <Select value={formData.category} onValueChange={(v) => setFormData({ ...formData, category: v })}>
                    <SelectTrigger id="template-category">
                      <SelectValue placeholder="Select category" />
                    </SelectTrigger>
                    <SelectContent>
                      {categories.map((cat: any) => (
                        <SelectItem key={cat._id} value={cat.name}>{cat.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <Label htmlFor="template-ack-type">Default Acknowledgment Type</Label>
                  <Select value={formData.defaultAcknowledgmentType} onValueChange={(v) => setFormData({ ...formData, defaultAcknowledgmentType: v })}>
                    <SelectTrigger id="template-ack-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="optional">Optional</SelectItem>
                      <SelectItem value="mandatory_grace">Mandatory - Grace Period</SelectItem>
                      <SelectItem value="mandatory_immediate">Mandatory - Immediate</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {formData.defaultAcknowledgmentType === 'mandatory_grace' && (
                <div>
                  <Label htmlFor="template-grace">Default Grace Period (Days)</Label>
                  <Input
                    id="template-grace"
                    type="number"
                    value={formData.defaultGracePeriodDays}
                    onChange={(e) => setFormData({ ...formData, defaultGracePeriodDays: e.target.value })}
                    placeholder="e.g., 7"
                  />
                </div>
              )}

              <div>
                <Label htmlFor="template-content">Template Content</Label>
                <Textarea
                  id="template-content"
                  value={formData.content}
                  onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                  placeholder="Enter the policy content template..."
                  rows={8}
                />
              </div>

              <div>
                <Label htmlFor="template-tags">Tags (comma-separated)</Label>
                <Input
                  id="template-tags"
                  value={formData.tags}
                  onChange={(e) => setFormData({ ...formData, tags: e.target.value })}
                  placeholder="e.g., hr, remote, work-from-home"
                />
              </div>

              <SubmitButton type="button" onClick={handleSubmit} pending={saving} pendingText="Saving…" className="w-full">
                {editingTemplate ? 'Update Template' : 'Create Template'}
              </SubmitButton>
            </div>
          </DialogContent>
        </Dialog>
      </CardHeader>

      <CardContent>
        {templates.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">
            <FileText className="h-12 w-12 mx-auto mb-4 opacity-50" />
            <p>No templates created yet</p>
            <p className="text-sm">Create templates to speed up policy creation</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {templates.map((template: any) => (
              <Card key={template._id} className="hover:shadow-md transition-shadow">
                <CardHeader>
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <CardTitle className="text-lg">{template.name}</CardTitle>
                      <div className="flex gap-2 mt-2">
                        <Badge variant="outline">{template.category}</Badge>
                        <Badge variant="secondary">{template.defaultAcknowledgmentType}</Badge>
                      </div>
                    </div>
                    <div className="flex gap-1">
                      <IconButton size="sm" label={`Edit ${template.name}`} onClick={() => handleEdit(template)}
                        icon={<Edit className="h-3 w-3" />} />
                      <IconButton size="sm" label={`Duplicate ${template.name}`} onClick={() => handleDuplicate(template)}
                        icon={<Copy className="h-3 w-3" />} />
                      <IconButton size="sm" label={`Delete ${template.name}`} onClick={() => void handleDelete(template)}
                        icon={<Trash2 className="h-3 w-3 text-error" />} />
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground mb-3">{template.description}</p>
                  {template.tags && template.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {template.tags.map((tag: string, idx: number) => (
                        <Badge key={idx} variant="outline" className="text-xs">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  )}
                  <div className="mt-3 text-xs text-muted-foreground">
                    Created: {formatDate(template.createdAt)}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
