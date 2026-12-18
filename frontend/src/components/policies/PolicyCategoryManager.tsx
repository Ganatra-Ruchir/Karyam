"use client";

import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Folder, Plus, Trash2, Edit, ToggleLeft, ToggleRight } from 'lucide-react';
import { IconButton } from '@/components/ui/icon-button';
import { SubmitButton } from '@/components/ui/submit-button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { formatDate } from '@/lib/format';
import { useToast } from '@/hooks/use-toast';
import api from '@/lib/api';
import { describeRequestError } from '@/lib/api/requestError';

export default function PolicyCategoryManager() {
  const [categories, setCategories] = useState([]);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [editingCategory, setEditingCategory] = useState<any>(null);
  const [formData, setFormData] = useState({
    name: '',
    description: ''
  });
  const { toast } = useToast();
  const confirm = useConfirm();

  useEffect(() => {
    fetchCategories();
  }, []);

  const fetchCategories = async () => {
    try {
      const response = await api.get('/policy-categories');
      setCategories(response.data);
    } catch (error) {
      toast({ title: describeRequestError(error, 'Categories could not be loaded.'), variant: 'destructive' });
    }
  };

  const handleSubmit = async () => {
    if (!formData.name.trim()) {
      toast({ title: 'Please enter category name', variant: 'destructive' });
      return;
    }

    if (saving) return;
    setSaving(true);
    try {
      if (editingCategory) {
        await api.put(`/policy-categories/${editingCategory._id}`, formData);
        toast({ title: 'Category updated successfully' });
      } else {
        await api.post('/policy-categories', formData);
        toast({ title: 'Category created successfully' });
      }

      setIsDialogOpen(false);
      setEditingCategory(null);
      resetForm();
      fetchCategories();
    } catch (error) {
      toast({
        title: describeRequestError(error, 'Error saving category'),
        variant: 'destructive'
      });
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (category: any) => {
    setEditingCategory(category);
    setFormData({
      name: category.name,
      description: category.description || ''
    });
    setIsDialogOpen(true);
  };

  const handleToggleActive = async (id: string, currentStatus: boolean) => {
    if (togglingId) return;
    setTogglingId(id);
    try {
      await api.put(`/policy-categories/${id}`, { isActive: !currentStatus });
      toast({ title: `Category ${!currentStatus ? 'activated' : 'deactivated'}` });
      fetchCategories();
    } catch (error) {
      toast({ title: describeRequestError(error, 'Error updating category'), variant: 'destructive' });
    } finally {
      setTogglingId(null);
    }
  };

  // Failures surface inside the dialog, which stays open so the person can retry or cancel.
  const handleDelete = (category: { _id: string; name: string }) =>
    confirm({
      title: `Delete "${category.name}"?`,
      description: 'This action cannot be undone.',
      confirmLabel: 'Delete',
      destructive: true,
      onConfirm: async () => {
        await api.delete(`/policy-categories/${category._id}`);
        toast({ title: 'Category deleted successfully' });
        fetchCategories();
      },
    });

  const resetForm = () => {
    setFormData({
      name: '',
      description: ''
    });
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2">
          <Folder className="h-5 w-5" />
          Policy Categories
        </CardTitle>
        <Dialog open={isDialogOpen} onOpenChange={(open) => {
          setIsDialogOpen(open);
          if (!open) {
            setEditingCategory(null);
            resetForm();
          }
        }}>
          <DialogTrigger asChild>
            <Button>
              <Plus className="h-4 w-4 mr-2" />
              Create Category
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{editingCategory ? 'Edit Category' : 'Create New Category'}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <Label htmlFor="category-name">Category Name *</Label>
                <Input
                  id="category-name"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="e.g., HR, IT, Security, Compliance"
                />
              </div>

              <div>
                <Label htmlFor="category-description">Description</Label>
                <Textarea
                  id="category-description"
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="Brief description of this category..."
                  rows={3}
                />
              </div>

              <div className="flex gap-2">
                <SubmitButton type="button" onClick={handleSubmit} pending={saving} pendingText="Saving…" className="flex-1">
                  {editingCategory ? 'Update Category' : 'Create Category'}
                </SubmitButton>
                <Button
                  variant="outline"
                  onClick={() => {
                    setIsDialogOpen(false);
                    setEditingCategory(null);
                    resetForm();
                  }}
                >
                  Cancel
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </CardHeader>

      <CardContent>
        {categories.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">
            <Folder className="h-12 w-12 mx-auto mb-4 opacity-50" />
            <p>No categories created yet</p>
            <p className="text-sm">Create categories to organize your policies</p>
          </div>
        ) : (
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {categories.map((category: any) => (
                  <TableRow key={category._id}>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2">
                        <Folder className="h-4 w-4 text-muted-foreground" />
                        {category.name}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-md">
                      <p className="text-sm text-muted-foreground truncate">
                        {category.description || 'No description'}
                      </p>
                    </TableCell>
                    <TableCell>
                      <Badge variant={category.isActive ? 'default' : 'secondary'}>
                        {category.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {formatDate(category.createdAt)}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        <IconButton
                          size="sm"
                          label={`${category.isActive ? 'Deactivate' : 'Activate'} ${category.name}`}
                          disabled={togglingId === category._id}
                          onClick={() => handleToggleActive(category._id, category.isActive)}
                          icon={category.isActive ? (
                            <ToggleRight className="h-4 w-4 text-success" />
                          ) : (
                            <ToggleLeft className="h-4 w-4 text-muted-foreground" />
                          )}
                        />
                        <IconButton
                          size="sm"
                          label={`Edit ${category.name}`}
                          onClick={() => handleEdit(category)}
                          icon={<Edit className="h-4 w-4" />}
                        />
                        <IconButton
                          size="sm"
                          label={`Delete ${category.name}`}
                          onClick={() => void handleDelete(category)}
                          icon={<Trash2 className="h-4 w-4 text-error" />}
                        />
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        {categories.length > 0 && (
          <div className="mt-6 grid grid-cols-2 md:grid-cols-4 gap-4">
            <Card className="p-4">
              <div className="text-2xl font-bold">{categories.length}</div>
              <p className="text-sm text-muted-foreground">Total Categories</p>
            </Card>
            <Card className="p-4">
              <div className="text-2xl font-bold text-success">
                {categories.filter((c: any) => c.isActive).length}
              </div>
              <p className="text-sm text-muted-foreground">Active</p>
            </Card>
            <Card className="p-4">
              <div className="text-2xl font-bold text-muted-foreground">
                {categories.filter((c: any) => !c.isActive).length}
              </div>
              <p className="text-sm text-muted-foreground">Inactive</p>
            </Card>
            <Card className="p-4">
              <div className="text-2xl font-bold">-</div>
              <p className="text-sm text-muted-foreground">Policies</p>
            </Card>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
