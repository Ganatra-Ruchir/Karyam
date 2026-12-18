'use client';

import React, { useEffect, useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { getContacts, deleteContact, Contact } from '@/lib/api/index';
import { contactStatusOf, reviewContact, importContacts, CONTACT_CATEGORY_OPTIONS, type ContactCategory } from '@/lib/api/contactsAPI';
import { useAuth } from '@/contexts/AuthContext';
import { ConfirmActionDialog, ReasonActionDialog } from '@/components/shared/ActionDialogs';
import { downloadCsv, toCsv } from '@/lib/csvExport';
import { describeRequestError } from '@/lib/api/requestError';
import { toast } from '@/components/ui/use-toast';
import { 
  Plus, 
  Search, 
  Edit2, 
  Trash2, 
  Phone, 
  Mail, 
  Filter, 
  Download, 
  Upload,
  X,
  RefreshCw,
  Users,
  Building2,
  FileText,
  AlertTriangle,
  Grid3x3,
  List,
  Table,
  ArrowUpDown,
  Star,
  Copy,
  Eye,
  Clock,
} from 'lucide-react';
import { todayInputValue } from '@/lib/format';
import EmptyState from '@/components/shared/EmptyState';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import Papa from 'papaparse';
import { useRealtime } from '@/hooks/useRealtime';
import { useIsRoot } from '@/hooks/useIsRoot';
import { usePermissions } from '@/contexts/PermissionContext';

type FilterOptions = {
  tags: string[];
  company: string[];
};

type ViewMode = 'grid' | 'list' | 'table';
type SortField = 'name' | 'company' | 'createdAt';
type SortOrder = 'asc' | 'desc';

const ITEMS_PER_PAGE = 12;

const CONTACT_CSV_COLUMNS: Array<[string, (c: Contact) => unknown]> = [
  ['Name', (c) => c.name],
  ['Email', (c) => c.email],
  ['Phone', (c) => c.phone],
  ['Company', (c) => c.company],
  ['Position', (c) => c.position],
  ['Address', (c) => c.address],
  ['Categories', (c) => (c.categories ?? []).join(', ')],
  ['GST Number', (c) => c.gstNumber],
  ['PAN Number', (c) => c.panNumber],
  ['Notes', (c) => c.notes],
  ['Tags', (c) => (c.tags ?? []).join(', ')],
  ['Status', (c) => contactStatusOf(c)],
];

export default function ContactsPage() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [allContacts, setAllContacts] = useState<Contact[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showFilterMenu, setShowFilterMenu] = useState(false);
  const [filterOptions, setFilterOptions] = useState<FilterOptions>({ tags: [], company: [] });
  const [activeFilters, setActiveFilters] = useState<{
    tags: string[],
    company: string[]
  }>({ tags: [], company: [] });
  const [contactToDelete, setContactToDelete] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');
  const [selectedContacts, setSelectedContacts] = useState<string[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  // Contacts are a shared directory. Anyone may propose (or import) contacts;
  // update_contact holders approve and edit any record, delete_contact holders
  // delete any record, and a proposer may edit or withdraw their own proposal
  // until it is approved. The server enforces the same rules; this hides what
  // would be refused.
  const { hasPermission } = usePermissions();
  const { user } = useAuth();
  const isRoot = useIsRoot();
  const canReview = isRoot || hasPermission('update_contact');
  const canDeleteAny = isRoot || hasPermission('delete_contact');
  const ownsOpenProposal = (c: Contact) =>
    !!user?._id && String(c.createdBy) === String(user._id) && contactStatusOf(c) !== 'approved';
  const canEditContact = (c: Contact) => canReview || ownsOpenProposal(c);
  const canDeleteContact = (c: Contact) => canDeleteAny || ownsOpenProposal(c);
  const [rejecting, setRejecting] = useState<Contact | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    fetchContacts();
    const savedFavorites = localStorage.getItem('contactFavorites');
    if (savedFavorites) setFavorites(JSON.parse(savedFavorites));
  }, []);

  useEffect(() => {
    sortAndFilterContacts();
  }, [sortField, sortOrder, allContacts, activeFilters, searchQuery]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, activeFilters]);

  // Which row is mid-decision, so its buttons can be disabled without freezing
  // the whole list.
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  /**
   * Approve or reject a proposal.
   *
   * A rejection has to say why — the server refuses one without a reason, and
   * the proposer has no way to correct a contact they were told nothing about.
   */
  const handleReview = async (contact: Contact, decision: 'approved' | 'rejected', note?: string): Promise<boolean> => {
    if (!contact._id) return false;

    setReviewingId(contact._id);
    try {
      await reviewContact(contact._id, decision, note);
      toast({
        title: decision === 'approved' ? 'Contact approved' : 'Contact rejected',
        description: decision === 'approved'
          ? `"${contact.name}" is now in the shared directory.`
          : `"${contact.name}" was returned to whoever proposed it, with your reason.`,
      });
      await fetchContacts();
      return true;
    } catch (error) {
      toast({
        title: 'Could not record the decision',
        description: describeRequestError(error, 'Try again.'),
        variant: 'destructive',
      });
      return false;
    } finally {
      setReviewingId(null);
    }
  };

  const fetchContacts = async () => {
    try {
      setIsLoading(true);
      const data = await getContacts();
      setContacts(data);
      setAllContacts(data);
      
      // Extract unique filter options
      const tagOptions = new Set<string>();
      const companyOptions = new Set<string>();
      
      data.forEach(contact => {
        if (contact.company) companyOptions.add(contact.company);
        if (contact.tags && contact.tags.length > 0) {
          contact.tags.forEach(tag => tagOptions.add(tag));
        }
      });
      
      setFilterOptions({
        tags: Array.from(tagOptions),
        company: Array.from(companyOptions)
      });
      
      setError(null);
    } catch (err) {
      setError(describeRequestError(err, 'Failed to load contacts. Please try again.'));
    } finally {
      setIsLoading(false);
    }
  };

  // Live updates, with the hook's polling fallback when the socket is down.
  useRealtime({
    events: {
      'contact:created': () => fetchContacts(),
      'contact:updated': () => fetchContacts(),
      'contact:deleted': () => fetchContacts(),
      'contact:reviewed': () => fetchContacts(),
    },
    pollingFn: async () => { await fetchContacts(); },
  });

  const refreshData = async () => {
    setIsRefreshing(true);
    await fetchContacts();
    setIsRefreshing(false);
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteContact(id);
      const updatedContacts = contacts.filter(contact => contact._id !== id);
      setContacts(updatedContacts);
      setAllContacts(allContacts.filter(contact => contact._id !== id));
      setSuccess('Contact deleted successfully');
      setContactToDelete(null);
      
      setTimeout(() => {
        setSuccess(null);
      }, 3000);
    } catch (err) {
      setError(describeRequestError(err, 'Failed to delete contact. Please try again.'));
      setContactToDelete(null);
    }
  };

  const sortAndFilterContacts = () => {
    let filtered = [...allContacts];

    // Search filter
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(c => 
        c.name?.toLowerCase().includes(query) ||
        c.email?.toLowerCase().includes(query) ||
        c.phone?.toLowerCase().includes(query) ||
        c.company?.toLowerCase().includes(query)
      );
    }

    // Active filters
    if (activeFilters.company.length > 0) {
      filtered = filtered.filter(c => c.company && activeFilters.company.includes(c.company));
    }
    if (activeFilters.tags.length > 0) {
      filtered = filtered.filter(c => c.tags?.some(tag => activeFilters.tags.includes(tag)));
    }

    // Sort
    filtered.sort((a, b) => {
      let aVal = '', bVal = '';
      if (sortField === 'name') {
        aVal = a.name.toLowerCase();
        bVal = b.name.toLowerCase();
      } else if (sortField === 'company') {
        aVal = (a.company || '').toLowerCase();
        bVal = (b.company || '').toLowerCase();
      } else if (sortField === 'createdAt') {
        return sortOrder === 'asc' 
          ? new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()
          : new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      }
      return sortOrder === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
    });

    setContacts(filtered);
  };

  const toggleFilter = (type: 'tags' | 'company', value: string) => {
    setActiveFilters(prev => {
      const currentFilters = [...prev[type]];
      const index = currentFilters.indexOf(value);
      return {
        ...prev,
        [type]: index === -1 ? [...currentFilters, value] : currentFilters.filter((_, i) => i !== index)
      };
    });
  };

  const clearFilters = () => {
    setActiveFilters({ tags: [], company: [] });
  };

  const exportContacts = () => {
    try {
      downloadCsv(toCsv(contacts, CONTACT_CSV_COLUMNS), `contacts_export_${todayInputValue()}`);

      setSuccess('Contacts exported successfully');
      setTimeout(() => setSuccess(null), 3000);
    } catch {
      setError('Failed to export contacts. Please try again.');
    }
  };

  const handleImportClick = () => {
    if (fileInputRef.current) {
      fileInputRef.current.click();
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';

    if (file.type !== 'text/csv' && !file.name.toLowerCase().endsWith('.csv')) {
      setError('Please upload a CSV file');
      return;
    }

    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim().toLowerCase(),
      complete: async (results) => {
        if (results.errors.length > 0) {
          setError(`Error parsing CSV (row ${(results.errors[0].row ?? 0) + 1}): ${results.errors[0].message}`);
          return;
        }
        const list = (v?: string) => (v || '').split(/[,;]/).map((t) => t.trim()).filter(Boolean);
        const rows = results.data.map((row) => ({
          name: (row.name || '').trim(),
          email: (row.email || '').trim(),
          phone: (row.phone || '').trim(),
          company: row.company || undefined,
          position: row.position || row.title || undefined,
          address: row.address || undefined,
          notes: row.notes || undefined,
          tags: list(row.tags),
          categories: list(row.categories).map((c) => c.toLowerCase())
            .filter((c): c is ContactCategory => CONTACT_CATEGORY_OPTIONS.some((o) => o.value === c)),
          gstNumber: row['gst number'] || row.gstnumber || undefined,
          panNumber: row['pan number'] || row.pannumber || undefined,
        }));
        if (rows.length === 0) {
          setError('The file has no contacts in it.');
          return;
        }

        setImporting(true);
        let created = 0;
        const failures: string[] = [];
        try {
          for (let i = 0; i < rows.length; i += 500) {
            const chunk = rows.slice(i, i + 500);
            try {
              const result = await importContacts(chunk);
              created += result.created;
              result.failed.forEach((f) => failures.push(`Row ${i + f.row}: ${f.message}`));
            } catch (err) {
              const data = (err as { response?: { data?: { failed?: Array<{ row: number; message: string }> } } })?.response?.data;
              if (data?.failed) data.failed.forEach((f) => failures.push(`Row ${i + f.row}: ${f.message}`));
              else failures.push(describeRequestError(err, `Rows ${i + 1}-${i + chunk.length} could not be imported`));
            }
          }
          await fetchContacts();
          if (failures.length) {
            setError(`Imported ${created} of ${rows.length} contacts. ${failures.slice(0, 5).join(' · ')}${failures.length > 5 ? ` · and ${failures.length - 5} more` : ''}`);
          } else {
            setSuccess(canReview
              ? `Imported ${created} contacts.`
              : `Proposed ${created} contacts. They join the directory once approved.`);
            setTimeout(() => setSuccess(null), 4000);
          }
        } finally {
          setImporting(false);
        }
      },
      error: (parseError: Error) => {
        setError(`Error parsing CSV: ${parseError.message}`);
      },
    });
  };

  const countActiveFilters = () => {
    return activeFilters.tags.length + activeFilters.company.length;
  };



  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
  };

  const toggleFavorite = (id: string) => {
    const newFavorites = favorites.includes(id)
      ? favorites.filter(f => f !== id)
      : [...favorites, id];
    setFavorites(newFavorites);
    localStorage.setItem('contactFavorites', JSON.stringify(newFavorites));
  };

  const toggleSelectContact = (id: string) => {
    setSelectedContacts(prev =>
      prev.includes(id) ? prev.filter(c => c !== id) : [...prev, id]
    );
  };

  const toggleSelectAll = () => {
    setSelectedContacts(selectedContacts.length === contacts.length ? [] : contacts.map(c => c._id!));
  };

  const bulkDelete = async () => {
    const results = await Promise.allSettled(selectedContacts.map(id => deleteContact(id)));
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    await fetchContacts();
    setSelectedContacts([]);
    if (failed.length) {
      setError(`${failed.length} of ${results.length} contacts could not be deleted: ${describeRequestError(failed[0].reason, 'try again')}`);
    } else {
      setSuccess(`Deleted ${results.length} contacts`);
      setTimeout(() => setSuccess(null), 3000);
    }
  };

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text)
      .then(() => {
        setSuccess(`${label} copied to clipboard`);
        setTimeout(() => setSuccess(null), 2000);
      })
      .catch(() => toast({ title: `Could not copy the ${label.toLowerCase()}`, description: 'Your browser blocked clipboard access.', variant: 'destructive' }));
  };

  const totalPages = Math.ceil(contacts.length / ITEMS_PER_PAGE);
  const paginatedContacts = contacts.slice(
    (currentPage - 1) * ITEMS_PER_PAGE,
    currentPage * ITEMS_PER_PAGE
  );

  const recentCount = allContacts.filter(c => {
    const createdDate = new Date(c.createdAt || 0);
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 7);
    return createdDate >= weekAgo;
  }).length;

  return (
    <>
      <PageShell>
      <div className="space-y-6">
        {/* Header */}
        <PageHeader
          title="Contacts"
          description="Manage your contact database"
          icon={Users}
          actions={
            <div className="flex gap-2">
              <input
                type="file"
                accept=".csv"
                className="hidden"
                ref={fileInputRef}
                onChange={handleFileUpload}
              />

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline">
                    <Download className="mr-2 h-4 w-4" /> Export
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuLabel>Export Options</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={exportContacts}>
                    <FileText className="mr-2 h-4 w-4" />
                    Export to CSV
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <Button variant="outline" onClick={handleImportClick} disabled={importing}>
                <Upload className="mr-2 h-4 w-4" /> {importing ? 'Importing...' : 'Import CSV'}
              </Button>

              <Button onClick={() => router.push('/dashboard/contacts/create')}>
                <Plus className="mr-2 h-4 w-4" />
                {canReview ? 'Add Contact' : 'Propose Contact'}
              </Button>
            </div>
          }
        />

        {/* Stats Cards */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Card>
            <CardContent className="p-6">
              <div className="flex justify-between items-center">
                <div>
                  <p className="text-sm text-muted-foreground">Total Contacts</p>
                  <p className="text-2xl font-semibold text-foreground">{allContacts.length}</p>
                </div>
                <div className="bg-primary/10 h-12 w-12 rounded-full flex items-center justify-center">
                  <Users className="text-primary" size={24} />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-6">
              <div className="flex justify-between items-center">
                <div>
                  <p className="text-sm text-muted-foreground">Companies</p>
                  <p className="text-2xl font-semibold text-foreground">{filterOptions.company.length}</p>
                </div>
                <div className="bg-primary/10 h-12 w-12 rounded-full flex items-center justify-center">
                  <Building2 className="text-primary" size={24} />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-6">
              <div className="flex justify-between items-center">
                <div>
                  <p className="text-sm text-muted-foreground">Favorites</p>
                  <p className="text-2xl font-semibold text-foreground">{favorites.length}</p>
                </div>
                <div className="bg-primary/10 h-12 w-12 rounded-full flex items-center justify-center">
                  <Star className="text-primary" size={24} />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-6">
              <div className="flex justify-between items-center">
                <div>
                  <p className="text-sm text-muted-foreground">Recent (7d)</p>
                  <p className="text-2xl font-semibold text-foreground">{recentCount}</p>
                </div>
                <div className="bg-primary/10 h-12 w-12 rounded-full flex items-center justify-center">
                  <Clock className="text-primary" size={24} />
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
        
        {/* Error/Success Alerts */}
        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription className="flex justify-between items-center">
              <span>{error}</span>
              <Button variant="ghost" size="sm" aria-label="Dismiss error" onClick={() => setError(null)}>
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </AlertDescription>
          </Alert>
        )}
        
        {success && (
          <Alert className="border-success bg-success-subtle text-success">
            <AlertDescription className="flex justify-between items-center">
              <span>{success}</span>
              <Button variant="ghost" size="sm" aria-label="Dismiss message" onClick={() => setSuccess(null)}>
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {/* Search and Filters */}
        <Card>
          <CardHeader className="pb-4">
            <div className="flex flex-col md:flex-row gap-4">
              {/* Search Bar */}
              <div className="flex-1 relative">
                <Input
                  type="text"
                  placeholder="Search by name, email, phone, or company..."
                  aria-label="Search contacts"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-10 pr-10"
                />
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <Search className="text-muted-foreground" size={18} />
                </div>
                {searchQuery && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="absolute inset-y-0 right-0 h-full px-3"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery('')}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </div>
              
              {/* Action Buttons */}
              <div className="flex gap-2">
                <Button 
                  variant="outline"
                  onClick={refreshData}
                  disabled={isRefreshing}
                >
                  <RefreshCw className={`mr-2 h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
                  Refresh
                </Button>

                {/* View Mode Toggle */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline">
                      {viewMode === 'grid' && <Grid3x3 className="mr-2 h-4 w-4" />}
                      {viewMode === 'list' && <List className="mr-2 h-4 w-4" />}
                      {viewMode === 'table' && <Table className="mr-2 h-4 w-4" />}
                      View
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuItem onClick={() => setViewMode('grid')}>
                      <Grid3x3 className="mr-2 h-4 w-4" /> Grid View
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setViewMode('list')}>
                      <List className="mr-2 h-4 w-4" /> List View
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setViewMode('table')}>
                      <Table className="mr-2 h-4 w-4" /> Table View
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>

                {/* Sort Dropdown */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline">
                      <ArrowUpDown className="mr-2 h-4 w-4" /> Sort
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuItem onClick={() => toggleSort('name')}>
                      Name {sortField === 'name' && (sortOrder === 'asc' ? '↑' : '↓')}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => toggleSort('company')}>
                      Company {sortField === 'company' && (sortOrder === 'asc' ? '↑' : '↓')}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => toggleSort('createdAt')}>
                      Date Added {sortField === 'createdAt' && (sortOrder === 'asc' ? '↑' : '↓')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                
                <DropdownMenu open={showFilterMenu} onOpenChange={setShowFilterMenu}>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" className={countActiveFilters() > 0 ? 'border-primary text-primary' : ''}>
                      <Filter className="mr-2 h-4 w-4" /> 
                      Filters
                      {countActiveFilters() > 0 && (
                        <Badge className="ml-2 h-5 w-5 p-0 flex items-center justify-center text-xs">
                          {countActiveFilters()}
                        </Badge>
                      )}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent className="w-64 p-4">
                    <div className="space-y-4">
                      <div className="flex justify-between items-center">
                        <h3 className="font-medium text-foreground">Filter Contacts</h3>
                        {countActiveFilters() > 0 && (
                          <Button variant="ghost" size="sm" onClick={clearFilters}>
                            Clear all
                          </Button>
                        )}
                      </div>
                      
                      {/* Company Filter */}
                      {filterOptions.company.length > 0 && (
                        <div>
                          <h4 className="text-sm font-medium text-foreground mb-2">Company</h4>
                          <div className="space-y-2 max-h-40 overflow-y-auto">
                            {filterOptions.company.map((company) => (
                              <div key={company} className="flex items-center space-x-2">
                                <Checkbox 
                                  id={`company-${company}`}
                                  checked={activeFilters.company.includes(company)}
                                  onCheckedChange={() => toggleFilter('company', company)}
                                />
                                <label 
                                  htmlFor={`company-${company}`}
                                  className="text-sm text-foreground cursor-pointer"
                                >
                                  {company}
                                </label>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      
                      {/* Tags Filter */}
                      {filterOptions.tags.length > 0 && (
                        <div>
                          <h4 className="text-sm font-medium text-foreground mb-2">Tags</h4>
                          <div className="space-y-2 max-h-40 overflow-y-auto">
                            {filterOptions.tags.map((tag) => (
                              <div key={tag} className="flex items-center space-x-2">
                                <Checkbox 
                                  id={`tag-${tag}`}
                                  checked={activeFilters.tags.includes(tag)}
                                  onCheckedChange={() => toggleFilter('tags', tag)}
                                />
                                <label 
                                  htmlFor={`tag-${tag}`}
                                  className="text-sm text-foreground cursor-pointer"
                                >
                                  {tag}
                                </label>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>

            {/* Active Filters Display */}
            {countActiveFilters() > 0 && (
              <div className="flex flex-wrap gap-2 pt-4 border-t border-border">
                {activeFilters.company.map(company => (
                  <Badge key={`company-${company}`} variant="secondary" className="flex items-center gap-1">
                    Company: {company}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-auto p-0 ml-1"
                      aria-label={`Remove company filter ${company}`}
                      onClick={() => toggleFilter('company', company)}
                    >
                      <X className="h-3 w-3" />
                    </Button>
                  </Badge>
                ))}
                
                {activeFilters.tags.map(tag => (
                  <Badge key={`tag-${tag}`} variant="secondary" className="flex items-center gap-1">
                    Tag: {tag}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-auto p-0 ml-1"
                      aria-label={`Remove tag filter ${tag}`}
                      onClick={() => toggleFilter('tags', tag)}
                    >
                      <X className="h-3 w-3" />
                    </Button>
                  </Badge>
                ))}
                
                <Button variant="ghost" size="sm" onClick={clearFilters} className="h-6">
                  Clear all filters
                </Button>
              </div>
            )}
          </CardHeader>
        </Card>

        {/* Bulk Actions Bar */}
        {selectedContacts.length > 0 && (
          <Card className="border-primary">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <Checkbox checked={true} onCheckedChange={toggleSelectAll} aria-label="Toggle select all contacts" />
                  <span className="font-medium">{selectedContacts.length} selected</span>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => {
                    downloadCsv(toCsv(contacts.filter(c => selectedContacts.includes(c._id!)), CONTACT_CSV_COLUMNS), 'selected_contacts');
                  }}>
                    <Download className="h-4 w-4 mr-2" /> Export Selected
                  </Button>
                  {canDeleteAny && (
                    <Button variant="destructive" size="sm" onClick={() => setConfirmBulkDelete(true)}>
                      <Trash2 className="h-4 w-4 mr-2" /> Delete Selected
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" aria-label="Clear selection" onClick={() => setSelectedContacts([])}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Loading State */}
        {isLoading ? (
          <div className="flex justify-center items-center h-64">
            <div className="text-center">
              <RefreshCw className="h-8 w-8 animate-spin mx-auto mb-4 text-muted-foreground" />
              <p className="text-muted-foreground">Loading contacts...</p>
            </div>
          </div>
        ) : (
          <>
            {/* Contacts Grid */}
            {contacts.length === 0 ? (
              <EmptyState
                icon={Users}
                title="No contacts found"
                description={
                  searchQuery || countActiveFilters() > 0
                    ? 'Try changing your search criteria or filters'
                    : 'Get started by adding your first contact'
                }
                action={!searchQuery && countActiveFilters() === 0 ? {
                  label: canReview ? 'Add Contact' : 'Propose Contact',
                  onClick: () => router.push('/dashboard/contacts/create'),
                } : undefined}
              />
            ) : (
              <>
                {/* Grid View */}
                {viewMode === 'grid' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {paginatedContacts.map((contact) => (
                      <Card key={contact._id} className="hover:shadow-lg transition-shadow">
                        <CardHeader className="pb-3">
                          <div className="flex justify-between items-start">
                            <div className="flex items-start gap-2 flex-1 min-w-0">
                              <Checkbox 
                                checked={selectedContacts.includes(contact._id!)}
                                onCheckedChange={() => toggleSelectContact(contact._id!)}
                                aria-label={`Select ${contact.name}`}
                              />
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2">
                                  <CardTitle className="text-lg truncate text-foreground">
                                    {contact.name}
                                  </CardTitle>
                                  {/* Only says something when there is something
                                      to say: an approved contact is just a
                                      contact, and badging every row "approved"
                                      is noise. */}
                                  {contactStatusOf(contact) === 'pending' && (
                                    <Badge variant="warning" className="shrink-0">Pending approval</Badge>
                                  )}
                                  {contactStatusOf(contact) === 'rejected' && (
                                    <Badge
                                      variant="destructive"
                                      className="shrink-0"
                                      title={contact.reviewNote || undefined}
                                    >
                                      Not approved
                                    </Badge>
                                  )}
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-6 w-6 p-0"
                                    aria-label={favorites.includes(contact._id!) ? `Remove ${contact.name} from favorites` : `Add ${contact.name} to favorites`}
                                    aria-pressed={favorites.includes(contact._id!)}
                                    onClick={() => toggleFavorite(contact._id!)}
                                  >
                                    <Star className={`h-4 w-4 ${favorites.includes(contact._id!) ? 'fill-warning text-warning' : ''}`} />
                                  </Button>
                                </div>
                                {contact.company && (
                                  <CardDescription className="flex items-center mt-1">
                                    <Building2 className="h-4 w-4 mr-1" />
                                    {contact.company}
                                  </CardDescription>
                                )}
                                {contact.position && (
                                  <p className="text-sm text-muted-foreground mt-1">{contact.position}</p>
                                )}
                              </div>
                            </div>
                            
                            <div className="flex gap-1">
                              {/* The decision sits on the record itself. A
                                  separate approvals screen would mean reviewing
                                  a contact without seeing the contact. */}
                              {canReview && contactStatusOf(contact) === 'pending' && (
                                <>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="text-success"
                                    disabled={reviewingId === contact._id}
                                    onClick={() => handleReview(contact, 'approved')}
                                  >
                                    Approve
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="text-destructive"
                                    disabled={reviewingId === contact._id}
                                    onClick={() => setRejecting(contact)}
                                  >
                                    Reject
                                  </Button>
                                </>
                              )}
                              <TooltipProvider>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button variant="ghost" size="sm" aria-label={`View ${contact.name}`} onClick={() => router.push(`/dashboard/contacts/${contact._id}`)}>
                                      <Eye className="h-4 w-4" />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent>Quick View</TooltipContent>
                                </Tooltip>
                              </TooltipProvider>
                              {canEditContact(contact) && (
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button variant="ghost" size="sm" aria-label={`Edit ${contact.name}`} onClick={() => router.push(`/dashboard/contacts/${contact._id}/edit`)}>
                                        <Edit2 className="h-4 w-4" />
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>Edit Contact</TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                              )}
                              {canDeleteContact(contact) && (
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button variant="ghost" size="sm" aria-label={`Delete ${contact.name}`} onClick={() => setContactToDelete(contact._id!)}>
                                        <Trash2 className="h-4 w-4 text-destructive" />
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>Delete Contact</TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                              )}
                            </div>
                          </div>
                        </CardHeader>
                        
                        <CardContent className="space-y-3">
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center flex-1 min-w-0">
                                <Phone className="text-muted-foreground mr-2 h-4 w-4 flex-shrink-0" />
                                <span className="text-sm truncate">{contact.phone}</span>
                              </div>
                              <div className="flex gap-1">
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button variant="ghost" size="sm" className="h-7 w-7 p-0" asChild>
                                        <a href={`tel:${contact.phone}`} aria-label={`Call ${contact.name}`}>
                                          <Phone className="h-3.5 w-3.5 text-success" />
                                        </a>
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>Call</TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button variant="ghost" size="sm" className="h-7 w-7 p-0" aria-label={`Copy ${contact.name}'s phone number`} onClick={() => copyToClipboard(contact.phone, 'Phone')}>
                                        <Copy className="h-3 w-3" />
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>Copy</TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                              </div>
                            </div>
                            
                            {contact.email && (
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center flex-1 min-w-0">
                                  <Mail className="text-muted-foreground mr-2 h-4 w-4 flex-shrink-0" />
                                  <span className="text-sm truncate" title={contact.email}>{contact.email}</span>
                                </div>
                                <div className="flex gap-1">
                                  <TooltipProvider>
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <Button variant="ghost" size="sm" className="h-7 w-7 p-0" asChild>
                                          <a href={`mailto:${contact.email}`} aria-label={`Email ${contact.name}`}>
                                            <Mail className="h-3.5 w-3.5 text-info" />
                                          </a>
                                        </Button>
                                      </TooltipTrigger>
                                      <TooltipContent>Email</TooltipContent>
                                    </Tooltip>
                                  </TooltipProvider>
                                  <TooltipProvider>
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <Button variant="ghost" size="sm" className="h-7 w-7 p-0" aria-label={`Copy ${contact.name}'s email`} onClick={() => copyToClipboard(contact.email!, 'Email')}>
                                          <Copy className="h-3 w-3" />
                                        </Button>
                                      </TooltipTrigger>
                                      <TooltipContent>Copy</TooltipContent>
                                    </Tooltip>
                                  </TooltipProvider>
                                </div>
                              </div>
                            )}
                          </div>
                          
                          {contact.tags && contact.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {contact.tags.slice(0, 3).map((tag) => (
                                <Badge key={tag} variant="secondary" className="text-xs cursor-pointer hover:bg-secondary/80" onClick={() => toggleFilter('tags', tag)}>
                                  {tag}
                                </Badge>
                              ))}
                              {contact.tags.length > 3 && (
                                <Badge variant="secondary" className="text-xs">+{contact.tags.length - 3}</Badge>
                              )}
                            </div>
                          )}
                          
                          {contact.notes && (
                            <div>
                              <p className="text-sm text-muted-foreground line-clamp-2">{contact.notes}</p>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}

                {/* List View */}
                {viewMode === 'list' && (
                  <div className="space-y-2">
                    {paginatedContacts.map((contact) => (
                      <Card key={contact._id} className="hover:shadow-md transition-shadow">
                        <CardContent className="p-4">
                          <div className="flex items-center gap-4">
                            <Checkbox checked={selectedContacts.includes(contact._id!)} onCheckedChange={() => toggleSelectContact(contact._id!)} aria-label={`Select ${contact.name}`} />
                            <Button variant="ghost" size="sm" className="h-6 w-6 p-0" aria-label={favorites.includes(contact._id!) ? `Remove ${contact.name} from favorites` : `Add ${contact.name} to favorites`} aria-pressed={favorites.includes(contact._id!)} onClick={() => toggleFavorite(contact._id!)}>
                              <Star className={`h-4 w-4 ${favorites.includes(contact._id!) ? 'fill-warning text-warning' : ''}`} />
                            </Button>
                            <div className="flex-1 grid grid-cols-1 md:grid-cols-4 gap-4">
                              <div>
                                <p className="font-medium">{contact.name}</p>
                                {contact.position && <p className="text-sm text-muted-foreground">{contact.position}</p>}
                              </div>
                              <div>
                                {contact.company && (
                                  <div className="flex items-center">
                                    <Building2 className="h-4 w-4 mr-1 text-muted-foreground" />
                                    <span className="text-sm">{contact.company}</span>
                                  </div>
                                )}
                              </div>
                              <div>
                                <div className="flex items-center gap-2">
                                  <Phone className="h-4 w-4 text-muted-foreground" />
                                  <span className="text-sm">{contact.phone}</span>
                                  <Button variant="ghost" size="sm" className="h-6 w-6 p-0" asChild>
                                    <a href={`tel:${contact.phone}`} aria-label={`Call ${contact.name}`}><Phone className="h-3 w-3 text-success" /></a>
                                  </Button>
                                </div>
                                {contact.email && (
                                  <div className="flex items-center gap-2 mt-1">
                                    <Mail className="h-4 w-4 text-muted-foreground" />
                                    <span className="text-sm truncate">{contact.email}</span>
                                    <Button variant="ghost" size="sm" className="h-6 w-6 p-0" asChild>
                                      <a href={`mailto:${contact.email}`} aria-label={`Email ${contact.name}`}><Mail className="h-3 w-3 text-info" /></a>
                                    </Button>
                                  </div>
                                )}
                              </div>
                              <div className="flex items-center gap-1">
                                {contact.tags && contact.tags.slice(0, 2).map((tag, i) => (
                                  <Badge key={i} variant="secondary" className="text-xs">{tag}</Badge>
                                ))}
                              </div>
                            </div>
                            <div className="flex gap-1">
                              <Button variant="ghost" size="sm" aria-label={`View ${contact.name}`} onClick={() => router.push(`/dashboard/contacts/${contact._id}`)}><Eye className="h-4 w-4" /></Button>
                              {canEditContact(contact) && (
                                <Button variant="ghost" size="sm" aria-label={`Edit ${contact.name}`} onClick={() => router.push(`/dashboard/contacts/${contact._id}/edit`)}><Edit2 className="h-4 w-4" /></Button>
                              )}
                              {canDeleteContact(contact) && (
                                <Button variant="ghost" size="sm" aria-label={`Delete ${contact.name}`} onClick={() => setContactToDelete(contact._id!)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                              )}
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}

                {/* Table View */}
                {viewMode === 'table' && (
                  <Card>
                    <CardContent className="p-0">
                      <div className="overflow-x-auto">
                        <table className="w-full">
                          <thead className="bg-muted/50">
                            <tr>
                              <th className="p-3 text-left">
                                <Checkbox checked={selectedContacts.length === contacts.length} onCheckedChange={toggleSelectAll} aria-label="Select all contacts" />
                              </th>
                              <th className="p-3 text-left"><span className="sr-only">Favorite</span></th>
                              <th className="p-3 text-left font-medium">Name</th>
                              <th className="p-3 text-left font-medium">Company</th>
                              <th className="p-3 text-left font-medium">Contact Info</th>
                              <th className="p-3 text-left font-medium">Tags</th>
                              <th className="p-3 text-right font-medium">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {paginatedContacts.map((contact) => (
                              <tr key={contact._id} className="border-t hover:bg-muted/30">
                                <td className="p-3">
                                  <Checkbox checked={selectedContacts.includes(contact._id!)} onCheckedChange={() => toggleSelectContact(contact._id!)} aria-label={`Select ${contact.name}`} />
                                </td>
                                <td className="p-3">
                                  <Button variant="ghost" size="sm" className="h-6 w-6 p-0" aria-label={favorites.includes(contact._id!) ? `Remove ${contact.name} from favorites` : `Add ${contact.name} to favorites`} aria-pressed={favorites.includes(contact._id!)} onClick={() => toggleFavorite(contact._id!)}>
                                    <Star className={`h-4 w-4 ${favorites.includes(contact._id!) ? 'fill-warning text-warning' : ''}`} />
                                  </Button>
                                </td>
                                <td className="p-3">
                                  <div>
                                    <p className="font-medium">{contact.name}</p>
                                    {contact.position && <p className="text-xs text-muted-foreground">{contact.position}</p>}
                                  </div>
                                </td>
                                <td className="p-3">{contact.company || '-'}</td>
                                <td className="p-3">
                                  <div className="space-y-1">
                                    <div className="flex items-center gap-2">
                                      <Phone className="h-3.5 w-3.5 text-muted-foreground" />
                                      <span className="text-sm">{contact.phone}</span>
                                      <Button variant="ghost" size="sm" className="h-6 w-6 p-0" asChild>
                                        <a href={`tel:${contact.phone}`} aria-label={`Call ${contact.name}`}><Phone className="h-3 w-3 text-success" /></a>
                                      </Button>
                                    </div>
                                    {contact.email && (
                                      <div className="flex items-center gap-2">
                                        <Mail className="h-3.5 w-3.5 text-muted-foreground" />
                                        <span className="text-sm truncate max-w-[200px]">{contact.email}</span>
                                        <Button variant="ghost" size="sm" className="h-6 w-6 p-0" asChild>
                                          <a href={`mailto:${contact.email}`} aria-label={`Email ${contact.name}`}><Mail className="h-3 w-3 text-info" /></a>
                                        </Button>
                                      </div>
                                    )}
                                  </div>
                                </td>
                                <td className="p-3">
                                  <div className="flex gap-1">
                                    {contact.tags && contact.tags.slice(0, 2).map((tag, i) => (
                                      <Badge key={i} variant="secondary" className="text-xs">{tag}</Badge>
                                    ))}
                                  </div>
                                </td>
                                <td className="p-3">
                                  <div className="flex gap-1 justify-end">
                                    <Button variant="ghost" size="sm" aria-label={`View ${contact.name}`} onClick={() => router.push(`/dashboard/contacts/${contact._id}`)}><Eye className="h-4 w-4" /></Button>
                                    {canEditContact(contact) && (
                                      <Button variant="ghost" size="sm" aria-label={`Edit ${contact.name}`} onClick={() => router.push(`/dashboard/contacts/${contact._id}/edit`)}><Edit2 className="h-4 w-4" /></Button>
                                    )}
                                    {canDeleteContact(contact) && (
                                      <Button variant="ghost" size="sm" aria-label={`Delete ${contact.name}`} onClick={() => setContactToDelete(contact._id!)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </CardContent>
                  </Card>
                )}

                {/* Pagination */}
                {totalPages > 1 && (
                  <Card className="mt-6">
                    <CardContent className="p-4">
                      <div className="flex items-center justify-between">
                        <div className="text-sm text-muted-foreground">
                          Showing {(currentPage - 1) * ITEMS_PER_PAGE + 1} to {Math.min(currentPage * ITEMS_PER_PAGE, contacts.length)} of {contacts.length} contacts
                        </div>
                        <div className="flex gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                            disabled={currentPage === 1}
                          >
                            Previous
                          </Button>
                          <div className="flex gap-1">
                            {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                              let pageNum;
                              if (totalPages <= 5) {
                                pageNum = i + 1;
                              } else if (currentPage <= 3) {
                                pageNum = i + 1;
                              } else if (currentPage >= totalPages - 2) {
                                pageNum = totalPages - 4 + i;
                              } else {
                                pageNum = currentPage - 2 + i;
                              }
                              return (
                                <Button
                                  key={pageNum}
                                  variant={currentPage === pageNum ? 'default' : 'outline'}
                                  size="sm"
                                  onClick={() => setCurrentPage(pageNum)}
                                  className="w-9"
                                >
                                  {pageNum}
                                </Button>
                              );
                            })}
                          </div>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                            disabled={currentPage === totalPages}
                          >
                            Next
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                )}
              </>
            )}
          </>
        )}
      </div>
      </PageShell>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={!!contactToDelete} onOpenChange={() => setContactToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Contact</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete this contact? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction 
              onClick={() => contactToDelete && handleDelete(contactToDelete)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ConfirmActionDialog
        open={confirmBulkDelete}
        onOpenChange={setConfirmBulkDelete}
        title={`Delete ${selectedContacts.length} contact${selectedContacts.length === 1 ? '' : 's'}?`}
        description="This cannot be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={bulkDelete}
      />

      <ReasonActionDialog
        open={!!rejecting}
        onOpenChange={(open) => !open && setRejecting(null)}
        title={`Reject "${rejecting?.name ?? ''}"?`}
        description="The proposer sees your reason and can correct and resubmit the contact."
        reasonLabel="Reason"
        confirmLabel="Reject"
        destructive
        onConfirm={(reason) => (rejecting ? handleReview(rejecting, 'rejected', reason) : false)}
      />
    </>
  );
}