'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRealtime } from '@/hooks/useRealtime';
import { 
  Plus, 
  Edit, 
  Trash2, 
  Search, 
  Filter, 
  RefreshCw,
  Download,
  Upload,
  Eye,
  Check,
  X,
  Activity,
  Users,
  Tag,
  FileText,
  Info,
  Wifi,
  WifiOff,
  Handshake,
  MoreVertical
} from 'lucide-react';
import { 
  partnersAPI, 
  Partner, 
  PartnerFilterParams, 
  PartnerStats 
} from '@/lib/api/index';
import Papa from 'papaparse';
import { useToast } from '@/hooks/use-toast';
import { describeRequestError } from '@/lib/api/requestError';
import { downloadCsv, toCsv } from '@/lib/csvExport';
import { ConfirmActionDialog } from '@/components/shared/ActionDialogs';
import { PARTNER_CATEGORIES, PartnerInput } from '@/lib/api/partnersAPI';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { formatDate, todayInputValue } from '@/lib/format';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { 
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue 
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useIsRoot } from '@/hooks/useIsRoot';
import { 
  Pagination, 
  PaginationContent, 
  PaginationItem, 
  PaginationLink, 
  PaginationNext, 
  PaginationPrevious 
} from "@/components/ui/pagination";

const PARTNER_TYPE_VALUES = ['regular', 'wholesale', 'vip'] as const;
const CATEGORY_VALUES = PARTNER_CATEGORIES.map((c) => c.value as string);

const PARTNER_CSV_COLUMNS: Array<[string, (p: Partner) => unknown]> = [
  ['Name', (p) => p.name],
  ['Email', (p) => p.email],
  ['Phone', (p) => p.phone],
  ['Contact Person', (p) => p.contactPerson],
  ['Designation', (p) => p.designation],
  ['Type', (p) => p.partnerType],
  ['Category', (p) => p.category],
  ['Status', (p) => (p.active ? 'Active' : 'Inactive')],
  ['Street', (p) => p.address?.street],
  ['City', (p) => p.address?.city],
  ['State', (p) => p.address?.state],
  ['Zip Code', (p) => p.address?.zipCode],
  ['Country', (p) => p.address?.country],
  ['GST Number', (p) => p.gstNumber],
  ['PAN', (p) => p.panNumber],
  ['Tags', (p) => (p.tags ?? []).join(', ')],
  ['Created', (p) => formatDate(p.createdAt)],
];

const IMPORT_TEMPLATE_HEADERS = ['Name*', 'Email*', 'Phone*', 'Type*', 'Category*', 'Street*', 'City*', 'State*', 'ZipCode*', 'Country*', 'Active', 'ContactPerson', 'Designation', 'GSTNumber', 'PAN', 'TaxId', 'CreditLimit', 'Notes', 'Tags'];

export default function PartnersPage() {
  const router = useRouter();
  // Partner records are readable by every team member and changeable only by
  // Root. The server enforces it; this hides the controls so nobody is offered
  // a button that will come back 403.
  const canEdit = useIsRoot();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [Partners, setPartners] = useState<Partner[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importProcessing, setImportProcessing] = useState(false);
  const [importResults, setImportResults] = useState<{
    total: number;
    success: number;
    errors: {row: number, message: string}[];
  } | null>(null);
  const [stats, setStats] = useState<PartnerStats | null>(null);
  const [pagination, setPagination] = useState({
    total: 0,
    page: 1,
    limit: 10,
    pages: 1
  });
  const [PartnerToDelete, setPartnerToDelete] = useState<string | null>(null);
  const [selectedPartners, setSelectedPartners] = useState<string[]>([]);
  const [editingField, setEditingField] = useState<{id: string, field: string} | null>(null);
  const [savedFilters, setSavedFilters] = useState<{name: string, filters: PartnerFilterParams}[]>([]);
  const [saveFilterName, setSaveFilterName] = useState('');
  const [showSaveFilter, setShowSaveFilter] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [retryCount, setRetryCount] = useState(0);
  
  const [filters, setFilters] = useState<PartnerFilterParams>({
    page: 1,
    limit: 10,
    sort: 'createdAt',
    order: 'desc'
  });

  useEffect(() => {
    const saved = localStorage.getItem('PartnerSavedFilters');
    if (saved) setSavedFilters(JSON.parse(saved));

    const handleOnline = () => {
      setIsOnline(true);
      toast({ title: 'Back online' });
      fetchPartners();
      fetchStats();
    };
    const handleOffline = () => {
      setIsOnline(false);
      toast({ title: 'You are offline', variant: 'destructive' });
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    setIsOnline(navigator.onLine);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchPartners();
    }, 150);
    return () => clearTimeout(timer);
  }, [filters]);

  useEffect(() => {
    fetchStats();
  }, []);

  const { connected } = useRealtime({
    events: {
      'partner:created': () => { fetchPartners(); fetchStats(); },
      'partner:updated': () => { fetchPartners(); fetchStats(); },
      'partner:deleted': () => { fetchPartners(); fetchStats(); }
    },
    pollingFn: async () => { await fetchPartners(); await fetchStats(); }
  });

  const fetchPartners = async (retry = 0) => {
    try {
      setLoading(true);
      const response = await partnersAPI.getAll(filters);
      setPartners(response.data);
      setPagination(response.pagination);
      setError(null);
      setRetryCount(0);
      if (retry > 0) toast({ title: 'Data loaded successfully' });
    } catch (err) {
      const errorMsg = describeRequestError(err, 'Network error');
      setError(`Failed to load partners: ${errorMsg}`);
      
      if (retry < 2 && isOnline) {
        setRetryCount(retry + 1);
        toast({ title: `Loading failed, retrying... (${retry + 1}/2)`, variant: 'destructive' });
        setTimeout(() => fetchPartners(retry + 1), 2000);
      } else {
        toast({ title: `Failed to load Partners: ${errorMsg}`, variant: 'destructive' });
      }
    } finally {
      setLoading(false);
    }
  };

  const fetchStats = async () => {
    try {
      const data = await partnersAPI.getStats();
      setStats(data);
    } catch (err) {
      const errorMsg = describeRequestError(err, 'Failed to load statistics');
      toast({ title: errorMsg, variant: 'destructive' });
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await partnersAPI.delete(id);
      toast({ title: 'Partner deleted successfully' });
      fetchPartners();
      fetchStats();
      setPartnerToDelete(null);
    } catch (err) {
      const errorMsg = describeRequestError(err, 'Try again.');
      toast({ title: `Failed to delete: ${errorMsg}`, variant: 'destructive' });
    }
  };

  const handleStatusToggle = async (id: string, currentStatus: boolean) => {
    try {
      await partnersAPI.updateStatus(id, !currentStatus);
      setPartners(prevPartners => 
        prevPartners.map(Partner => 
          Partner._id === id ? { ...Partner, active: !currentStatus } : Partner
        )
      );
      toast({ title: `Partner ${!currentStatus ? 'activated' : 'deactivated'} successfully` });
    } catch (err) {
      const errorMsg = describeRequestError(err, 'Try again.');
      toast({ title: `Failed to update status: ${errorMsg}`, variant: 'destructive' });
    }
  };

  const handleBulkDelete = async () => {
    const results = await Promise.allSettled(selectedPartners.map(id => partnersAPI.delete(id)));
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    const deleted = results.length - failed.length;
    if (failed.length === 0) {
      toast({ title: `${deleted} partner${deleted === 1 ? '' : 's'} deleted` });
    } else {
      toast({
        title: `${deleted} deleted, ${failed.length} not deleted`,
        description: describeRequestError(failed[0].reason, 'Some partners could not be deleted.'),
        variant: 'destructive',
      });
    }
    setSelectedPartners([]);
    fetchPartners();
    fetchStats();
  };

  const handleBulkStatusUpdate = async (status: boolean) => {
    try {
      await Promise.all(selectedPartners.map(id => partnersAPI.updateStatus(id, status)));
      toast({ title: `${selectedPartners.length} Partners updated` });
      setSelectedPartners([]);
      fetchPartners();
    } catch (err) {
      const errorMsg = describeRequestError(err, 'Try again.');
      toast({ title: `Failed to update Partners: ${errorMsg}`, variant: 'destructive' });
    }
  };

  const confirmBulkStatusUpdate = (status: boolean) => {
    const count = selectedPartners.length;
    return confirm({
      title: `${status ? 'Activate' : 'Deactivate'} ${count} partner${count === 1 ? '' : 's'}?`,
      description: status
        ? 'They show as active again everywhere partners are listed.'
        : 'They stay on record and can be reactivated later.',
      confirmLabel: status ? 'Activate' : 'Deactivate',
      destructive: !status,
      onConfirm: () => handleBulkStatusUpdate(status),
    });
  };

  const handleBulkExport = () => {
    const selected = Partners.filter(c => selectedPartners.includes(c._id));
    downloadCsv(toCsv(selected, PARTNER_CSV_COLUMNS), `partners-selected-${todayInputValue()}`);
    toast({ title: 'Selected partners exported' });
  };

  const handleInlineEdit = async (id: string, field: 'partnerType', value: Partner['partnerType']) => {
    try {
      await partnersAPI.update(id, { [field]: value });
      setPartners(prev => prev.map(c => c._id === id ? { ...c, [field]: value } : c));
      setEditingField(null);
      toast({ title: 'Updated successfully' });
    } catch (err) {
      const errorMsg = describeRequestError(err, 'Try again.');
      toast({ title: `Failed to update: ${errorMsg}`, variant: 'destructive' });
    }
  };

  const toggleSelectAll = () => {
    if (selectedPartners.length === Partners.length) {
      setSelectedPartners([]);
    } else {
      setSelectedPartners(Partners.map(c => c._id));
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedPartners(prev => 
      prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
    );
  };

  const saveCurrentFilter = () => {
    if (!saveFilterName.trim()) return;
    const newFilter = { name: saveFilterName, filters: { ...filters, page: 1 } };
    const updated = [...savedFilters, newFilter];
    setSavedFilters(updated);
    localStorage.setItem('PartnerSavedFilters', JSON.stringify(updated));
    toast({ title: 'Filter saved' });
    setSaveFilterName('');
    setShowSaveFilter(false);
  };

  const loadSavedFilter = (saved: { name: string; filters: PartnerFilterParams }) => {
    setFilters(saved.filters);
    setSearchTerm(saved.filters.search || '');
    toast({ title: `Loaded "${saved.name}"` });
  };

  const deleteSavedFilter = (index: number) => {
    const updated = savedFilters.filter((_, i) => i !== index);
    setSavedFilters(updated);
    localStorage.setItem('PartnerSavedFilters', JSON.stringify(updated));
    toast({ title: 'Filter deleted' });
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters(prev => ({
        ...prev,
        search: searchTerm.trim() || undefined,
        page: 1
      }));
    }, 150);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const handleFilterChange = (filterName: keyof PartnerFilterParams, value: PartnerFilterParams[keyof PartnerFilterParams]) => {
    setFilters({
      ...filters,
      [filterName]: value,
      page: 1
    });
  };

  const handlePageChange = (newPage: number) => {
    if (newPage > 0 && newPage <= pagination.pages) {
      setFilters({
        ...filters,
        page: newPage
      });
    }
  };

  const exportToCSV = () => {
    downloadCsv(toCsv(Partners, PARTNER_CSV_COLUMNS), `partners-${todayInputValue()}`);
    toast({ title: 'Partners exported to CSV' });
  };

  const downloadCSVTemplate = () => {
    downloadCsv(IMPORT_TEMPLATE_HEADERS.join(','), 'partner-import-template');
    toast({ title: 'Template downloaded' });
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      const file = files[0];
      if (file.name.endsWith('.csv')) {
        setImportFile(file);
        setImportResults(null);
      } else {
        toast({ title: 'Please select a CSV file', variant: 'destructive' });
        e.target.value = '';
      }
    }
  };
  
  const importPartners = async () => {
    if (!importFile) {
      toast({ title: 'Please select a file to import', variant: 'destructive' });
      return;
    }
    if (importFile.size > 1024 * 1024) {
      toast({ title: 'The file is larger than 1 MB', variant: 'destructive' });
      return;
    }

    setImportProcessing(true);
    setImportResults(null);
    try {
      const { data, errors } = await parseCSV(importFile);
      if (data.length === 0 && errors.length > 0) {
        setImportResults({ total: errors.length, success: 0, errors });
        return;
      }

      const results = await processImportData(data);
      const allErrors = [...errors, ...results.errors].sort((a, b) => a.row - b.row);
      setImportResults({ total: data.length + errors.length, success: results.success, errors: allErrors });

      if (results.success > 0) {
        fetchPartners();
        fetchStats();
      }
      if (allErrors.length === 0) {
        toast({ title: `Imported ${results.success} partners` });
        setTimeout(() => {
          setImportModalOpen(false);
          setImportFile(null);
          setImportResults(null);
        }, 3000);
      } else {
        toast({ title: `Import finished with ${allErrors.length} error${allErrors.length === 1 ? '' : 's'}`, variant: 'destructive' });
      }
    } catch (err) {
      toast({ title: 'Could not import partners', description: describeRequestError(err, 'The file could not be processed.'), variant: 'destructive' });
      setImportResults({ total: 0, success: 0, errors: [{ row: 0, message: 'Failed to process file' }] });
    } finally {
      setImportProcessing(false);
    }
  };

  /** Rows are numbered as in the spreadsheet (row 1 is the header). */
  const parseCSV = (file: File): Promise<{ data: Array<{ row: number; record: PartnerInput }>; errors: { row: number; message: string }[] }> =>
    new Promise((resolve, reject) => {
      Papa.parse<Record<string, string>>(file, {
        header: true,
        skipEmptyLines: 'greedy',
        transformHeader: (h) => h.replace(/\*/g, '').trim().toLowerCase().replace(/[\s_-]+/g, ''),
        error: (err: Error) => reject(err),
        complete: (results) => {
          const required = ['name', 'email', 'phone', 'type', 'category', 'street', 'city', 'state', 'zipcode', 'country'];
          const headers = results.meta.fields ?? [];
          const missing = required.filter((f) => !headers.includes(f));
          if (missing.length > 0) {
            resolve({ data: [], errors: [{ row: 1, message: `Missing required columns: ${missing.join(', ')}` }] });
            return;
          }

          const data: Array<{ row: number; record: PartnerInput }> = [];
          const errors: { row: number; message: string }[] = [];
          results.data.forEach((raw, index) => {
            const row = index + 2;
            const get = (key: string) => (raw[key] ?? '').trim();
            const blank = required.filter((f) => !get(f));
            if (blank.length > 0) {
              errors.push({ row, message: `Missing ${blank.join(', ')}` });
              return;
            }
            const type = get('type').toLowerCase();
            if (!(PARTNER_TYPE_VALUES as readonly string[]).includes(type)) {
              errors.push({ row, message: `Type must be one of ${PARTNER_TYPE_VALUES.join(', ')}` });
              return;
            }
            const category = get('category').toLowerCase().replace(/\s+/g, '_');
            if (!CATEGORY_VALUES.includes(category)) {
              errors.push({ row, message: `Category must be one of ${CATEGORY_VALUES.join(', ')}` });
              return;
            }
            const creditLimit = get('creditlimit');
            if (creditLimit && !(Number(creditLimit) >= 0)) {
              errors.push({ row, message: 'Credit limit must be a number of zero or more' });
              return;
            }
            data.push({
              row,
              record: {
                name: get('name'),
                email: get('email'),
                phone: get('phone'),
                partnerType: type as PartnerInput['partnerType'],
                category: category as PartnerInput['category'],
                active: get('active') ? get('active').toLowerCase() !== 'false' : true,
                address: {
                  street: get('street'),
                  city: get('city'),
                  state: get('state'),
                  zipCode: get('zipcode'),
                  country: get('country'),
                },
                contactPerson: get('contactperson') || undefined,
                designation: get('designation') || undefined,
                gstNumber: get('gstnumber') || undefined,
                panNumber: get('pan') || get('pannumber') || undefined,
                taxId: get('taxid') || undefined,
                creditLimit: creditLimit ? Number(creditLimit) : undefined,
                notes: get('notes') || undefined,
                tags: get('tags') ? get('tags').split(/[,;]/).map((t) => t.trim()).filter(Boolean) : undefined,
              },
            });
          });
          resolve({ data, errors });
        },
      });
    });

  const processImportData = async (data: Array<{ row: number; record: PartnerInput }>): Promise<{
    success: number;
    errors: { row: number; message: string }[];
  }> => {
    const errors: { row: number; message: string }[] = [];
    let successCount = 0;
    for (const { row, record } of data) {
      try {
        await partnersAPI.create(record);
        successCount++;
      } catch (err) {
        errors.push({ row, message: describeRequestError(err, 'Failed to create partner') });
      }
    }
    return { success: successCount, errors };
  };

  return (
    <>
      <PageShell>
      <div className="space-y-6">
        {/* Header */}
        <PageHeader
          title="Partners"
          description="Manage and track your Partner relationships"
          icon={Handshake}
          actions={
            <div className="flex items-center gap-2">
              {!isOnline && (
                <Badge variant="destructive" className="flex items-center gap-1">
                  <WifiOff className="h-3 w-3" />
                  Offline
                </Badge>
              )}
              <Badge variant={connected ? "default" : "secondary"} className="flex items-center gap-1">
                {connected ? <Wifi className="h-3 w-3" /> : <Activity className="h-3 w-3" />}
                {connected ? 'Live' : 'Polling'}
              </Badge>
              {canEdit && (
                <Button className="shadow-sm" asChild>
                  <Link href="/dashboard/partners/create">
                    <Plus className="mr-2 h-4 w-4" /> Add Partner
                  </Link>
                </Button>
              )}
            </div>
          }
        />

        {/* Stats Cards */}
        {stats && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <Card className="border-l-4 border-l-primary shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="p-6">
                <div className="flex justify-between items-start">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-muted-foreground">Total Partners</p>
                    <p className="text-3xl font-bold text-foreground">{stats.totalCount}</p>
                    <div className="flex gap-3 text-xs mt-2">
                      <span className="flex items-center gap-1 text-success">
                        <div className="h-2 w-2 rounded-full bg-success"></div>
                        {stats.activeCount} Active
                      </span>
                      <span className="flex items-center gap-1 text-error">
                        <div className="h-2 w-2 rounded-full bg-error"></div>
                        {stats.inactiveCount} Inactive
                      </span>
                    </div>
                  </div>
                  <div className="bg-primary/10 h-14 w-14 rounded-xl flex items-center justify-center">
                    <Users className="text-primary h-7 w-7" />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-info shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="p-6">
                <div className="flex justify-between items-start">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-muted-foreground">Partner Types</p>
                    <div className="flex flex-wrap gap-2 mt-3">
                      {stats.byType.map(type => (
                        <Badge key={type._id} variant="secondary" className="text-xs capitalize">
                          {type._id || 'Other'}: {type.count}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <div className="bg-info-subtle h-14 w-14 rounded-xl flex items-center justify-center">
                    <Tag className="text-info h-7 w-7" />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-warning shadow-sm hover:shadow-md transition-shadow sm:col-span-2 lg:col-span-1">
              <CardContent className="p-6">
                <div className="flex justify-between items-start">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-muted-foreground">Top Countries</p>
                    <div className="flex flex-wrap gap-2 mt-3">
                      {stats.byCountry.slice(0, 3).map(country => (
                        <Badge key={country._id} variant="outline" className="text-xs">
                          {country._id}: {country.count}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <div className="bg-warning-subtle h-14 w-14 rounded-xl flex items-center justify-center">
                    <Activity className="text-warning h-7 w-7" />
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        )}
        
        {/* Search & Actions */}
        <Card className="shadow-sm">
          <CardContent className="p-4">
            <div className="flex flex-col md:flex-row md:items-center gap-3">
              <div className="relative flex-grow">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground h-4 w-4" />
                <Input
                  type="text"
                  placeholder="Search partners by name, email, or phone..."
                  aria-label="Search partners"
                  className="pl-10 pr-10 h-10"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
                {searchTerm && (
                  <button 
                    type="button"
                    aria-label="Clear search"
                    className="absolute right-3 top-1/2 -translate-y-1/2" 
                    onClick={() => setSearchTerm('')}
                  >
                    <X className="text-muted-foreground hover:text-foreground h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {selectedPartners.length > 0 && (
                  <>
                    <Badge variant="secondary" className="px-2 sm:px-3 py-1 text-xs">
                      {selectedPartners.length} selected
                    </Badge>
                    {/* Export is a read action and stays available to everyone. */}
                    <Button variant="outline" size="sm" onClick={handleBulkExport} className="h-8 text-xs">
                      <Download className="mr-1 h-3 w-3" /> <span className="hidden sm:inline">Export</span>
                    </Button>
                    {canEdit && (
                      <>
                        <Button variant="outline" size="sm" onClick={() => confirmBulkStatusUpdate(true)} className="h-8 text-xs">
                          <Check className="mr-1 h-3 w-3" /> <span className="hidden sm:inline">Activate</span>
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => confirmBulkStatusUpdate(false)} className="h-8 text-xs">
                          <X className="mr-1 h-3 w-3" /> <span className="hidden sm:inline">Deactivate</span>
                        </Button>
                        <Button variant="destructive" size="sm" onClick={() => setConfirmBulkDelete(true)} className="h-8 text-xs">
                          <Trash2 className="mr-1 h-3 w-3" /> <span className="hidden sm:inline">Delete</span>
                        </Button>
                      </>
                    )}
                  </>
                )}
                <Button 
                  variant="outline" 
                  onClick={() => setFilterOpen(!filterOpen)}
                  className="h-10"
                >
                  <Filter className="mr-2 h-4 w-4" /> Filters
                </Button>
                <Button 
                  variant="outline"
                  onClick={() => {
                    fetchPartners();
                    fetchStats();
                    toast({ title: 'Data refreshed' });
                  }}
                  className="h-10"
                >
                  <RefreshCw className="mr-2 h-4 w-4" /> Refresh
                </Button>
                {canEdit && (
                  <Button 
                    variant="outline"
                    onClick={() => setImportModalOpen(true)}
                    className="h-10"
                  >
                    <Upload className="mr-2 h-4 w-4" /> Import
                  </Button>
                )}
                <Button 
                  variant="outline" 
                  disabled={Partners.length === 0} 
                  onClick={exportToCSV}
                  className="h-10"
                >
                  <Download className="mr-2 h-4 w-4" /> Export
                </Button>
              </div>
            </div>

            {filterOpen && (
              <div className="pt-4 border-t border-border mt-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                  <div>
                    <label htmlFor="partner-filter-type" className="block text-sm font-medium text-foreground mb-2">Partner Type</label>
                    <Select
                      value={filters.type || 'all'}
                      onValueChange={(value) => handleFilterChange('type', value === 'all' ? undefined : value)}
                    >
                      <SelectTrigger id="partner-filter-type">
                        <SelectValue placeholder="All Types" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Types</SelectItem>
                        <SelectItem value="regular">Regular</SelectItem>
                        <SelectItem value="wholesale">Wholesale</SelectItem>
                        <SelectItem value="vip">VIP</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <label htmlFor="partner-filter-status" className="block text-sm font-medium text-foreground mb-2">Status</label>
                    <Select
                      value={filters.active === undefined ? 'all' : filters.active.toString()}
                      onValueChange={(value) => {
                        handleFilterChange('active', value === 'all' ? undefined : value === 'true');
                      }}
                    >
                      <SelectTrigger id="partner-filter-status">
                        <SelectValue placeholder="All Statuses" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Statuses</SelectItem>
                        <SelectItem value="true">Active</SelectItem>
                        <SelectItem value="false">Inactive</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <label htmlFor="partner-filter-country" className="block text-sm font-medium text-foreground mb-2">Country</label>
                    <Select
                      value={filters.country || 'all'}
                      onValueChange={(value) => handleFilterChange('country', value === 'all' ? undefined : value)}
                    >
                      <SelectTrigger id="partner-filter-country">
                        <SelectValue placeholder="All Countries" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Countries</SelectItem>
                        {stats?.byCountry.map(c => (
                          <SelectItem key={c._id} value={c._id}>{c._id}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <label htmlFor="partner-filter-tags" className="block text-sm font-medium text-foreground mb-2">Tags</label>
                    <Input
                      id="partner-filter-tags"
                      placeholder="Enter tag..."
                      value={filters.tags || ''}
                      onChange={(e) => handleFilterChange('tags', e.target.value || undefined)}
                    />
                  </div>

                  <div>
                    <label htmlFor="partner-filter-from" className="block text-sm font-medium text-foreground mb-2">From Date</label>
                    <Input
                      id="partner-filter-from"
                      type="date"
                      value={filters.startDate || ''}
                      onChange={(e) => handleFilterChange('startDate', e.target.value || undefined)}
                    />
                  </div>

                  <div>
                    <label htmlFor="partner-filter-to" className="block text-sm font-medium text-foreground mb-2">To Date</label>
                    <Input
                      id="partner-filter-to"
                      type="date"
                      value={filters.endDate || ''}
                      onChange={(e) => handleFilterChange('endDate', e.target.value || undefined)}
                    />
                  </div>

                  <div>
                    <label htmlFor="partner-filter-sort" className="block text-sm font-medium text-foreground mb-2">Sort By</label>
                    <Select
                      value={filters.sort}
                      onValueChange={(value) => handleFilterChange('sort', value)}
                    >
                      <SelectTrigger id="partner-filter-sort">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="createdAt">Date Created</SelectItem>
                        <SelectItem value="name">Name</SelectItem>
                        <SelectItem value="email">Email</SelectItem>
                        <SelectItem value="totalOrders">Total Orders</SelectItem>
                        <SelectItem value="lastPurchaseDate">Last Purchase</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <label htmlFor="partner-filter-order" className="block text-sm font-medium text-foreground mb-2">Order</label>
                    <Select
                      value={filters.order}
                      onValueChange={(value) => handleFilterChange('order', value as 'asc' | 'desc')}
                    >
                      <SelectTrigger id="partner-filter-order">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="desc">Descending</SelectItem>
                        <SelectItem value="asc">Ascending</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                
                {savedFilters.length > 0 && (
                  <div className="mt-4">
                    <p className="block text-sm font-medium text-foreground mb-2">Saved Filters</p>
                    <div className="flex flex-wrap gap-2">
                      {savedFilters.map((saved, idx) => (
                        <Badge key={idx} variant="outline" className="gap-1">
                          <button type="button" onClick={() => loadSavedFilter(saved)}>{saved.name}</button>
                          <button type="button" aria-label={`Delete saved filter ${saved.name}`} onClick={() => deleteSavedFilter(idx)}>
                            <X className="h-3 w-3" />
                          </button>
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
                
                <div className="mt-4 flex justify-between items-center">
                  <div className="flex gap-2">
                    {showSaveFilter ? (
                      <div className="flex gap-2">
                        <Input
                          placeholder="Filter name..."
                          aria-label="Saved filter name"
                          value={saveFilterName}
                          onChange={(e) => setSaveFilterName(e.target.value)}
                          className="w-40"
                        />
                        <Button size="sm" onClick={saveCurrentFilter}>Save</Button>
                        <Button size="sm" variant="outline" onClick={() => setShowSaveFilter(false)}>Cancel</Button>
                      </div>
                    ) : (
                      <Button variant="outline" size="sm" onClick={() => setShowSaveFilter(true)}>
                        Save Current Filter
                      </Button>
                    )}
                  </div>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setFilters({
                        page: 1,
                        limit: 10,
                        sort: 'createdAt',
                        order: 'desc'
                      });
                      setSearchTerm('');
                      toast({ title: 'Filters reset' });
                    }}
                  >
                    Reset Filters
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
        
        {/* Error Alert */}
        {error && (
          <Alert variant="destructive">
            <X className="h-4 w-4" />
            <AlertDescription className="flex justify-between items-center">
              <span>{error}</span>
              <div className="flex gap-2">
                {retryCount > 0 && (
                  <span className="text-xs">Retrying...</span>
                )}
                <Button 
                  variant="ghost" 
                  size="sm"
                  onClick={() => {
                    fetchPartners();
                    setError(null);
                  }}
                  disabled={retryCount > 0}
                >
                  Try Again
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}
        
        {/* Partners Table */}
        <Card className="shadow-sm">
          <CardHeader className="border-b">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>All Partners</CardTitle>
                <CardDescription className="mt-1">
                  {pagination.total} total Partners
                </CardDescription>
              </div>
              {loading && <RefreshCw className="h-5 w-5 animate-spin text-primary" />}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {loading && Partners.length === 0 ? (
              <div className="p-6 space-y-4">
                {[...Array(5)].map((_, i) => (
                  <div key={i} className="flex items-center space-x-4 p-4 border rounded-lg">
                    <div className="h-12 w-12 bg-muted rounded-full animate-pulse" />
                    <div className="flex-1 space-y-2">
                      <div className="h-4 bg-muted rounded animate-pulse w-1/3" />
                      <div className="h-3 bg-muted rounded animate-pulse w-1/2" />
                    </div>
                    <div className="h-6 w-20 bg-muted rounded animate-pulse" />
                    <div className="h-8 w-28 bg-muted rounded animate-pulse" />
                  </div>
                ))}
              </div>
            ) : Partners.length > 0 ? (
              <>
                {/* Desktop Table View */}
                <div className="hidden md:block">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/50">
                        <TableHead className="w-12">
                          <input
                            type="checkbox"
                            aria-label="Select all partners on this page"
                            checked={selectedPartners.length === Partners.length}
                            onChange={toggleSelectAll}
                            className="rounded border-input"
                          />
                        </TableHead>
                        <TableHead>Name</TableHead>
                        <TableHead>Email</TableHead>
                        <TableHead>Phone</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Created</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {Partners.map((Partner) => (
                        <TableRow key={Partner._id} className="hover:bg-muted/30 transition-colors">
                          <TableCell>
                            <input
                              type="checkbox"
                              aria-label={`Select ${Partner.name}`}
                              checked={selectedPartners.includes(Partner._id)}
                              onChange={() => toggleSelect(Partner._id)}
                              className="rounded border-input"
                            />
                          </TableCell>
                          <TableCell>
                            <div>
                              <Link href={`/dashboard/partners/${Partner._id}`}>
                                <span className="text-primary hover:underline font-medium cursor-pointer">
                                  {Partner.name}
                                </span>
                              </Link>
                              {Partner.tags && Partner.tags.length > 0 && (
                                <div className="flex mt-1 gap-1">
                                  {Partner.tags.slice(0, 2).map(tag => (
                                    <Badge key={tag} variant="secondary" className="text-xs">
                                      {tag}
                                    </Badge>
                                  ))}
                                  {Partner.tags.length > 2 && (
                                    <Badge variant="secondary" className="text-xs">
                                      +{Partner.tags.length - 2}
                                    </Badge>
                                  )}
                                </div>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-muted-foreground">{Partner.email}</TableCell>
                          <TableCell className="text-muted-foreground">{Partner.phone}</TableCell>
                          <TableCell>
                            {editingField?.id === Partner._id && editingField?.field === 'partnerType' ? (
                              <Select
                                value={Partner.partnerType}
                                onValueChange={(val) => handleInlineEdit(Partner._id, 'partnerType', val as Partner['partnerType'])}
                              >
                                <SelectTrigger className="h-7 w-28">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="regular">Regular</SelectItem>
                                  <SelectItem value="wholesale">Wholesale</SelectItem>
                                  <SelectItem value="vip">VIP</SelectItem>
                                </SelectContent>
                              </Select>
                            ) : (
                              canEdit ? (
                                <button type="button" aria-label={`Change type of ${Partner.name}`}
                                  onClick={() => setEditingField({id: Partner._id, field: 'partnerType'})}>
                                  <Badge variant="outline" className="capitalize cursor-pointer">{Partner.partnerType}</Badge>
                                </button>
                              ) : (
                                <Badge variant="outline" className="capitalize">{Partner.partnerType}</Badge>
                              )
                            )}
                          </TableCell>
                          <TableCell>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={!canEdit}
                              onClick={() => canEdit && handleStatusToggle(Partner._id, Partner.active)}
                              aria-label={canEdit ? `${Partner.active ? 'Deactivate' : 'Activate'} ${Partner.name}` : undefined}
                              className={`h-6 px-2 text-xs font-medium ${
                                Partner.active
                                  ? 'text-success bg-success-subtle hover:bg-success-subtle/80 border border-success'
                                  : 'text-error bg-error-subtle hover:bg-error-subtle/80 border border-error'
                              }`}
                            >
                              {Partner.active ? 'Active' : 'Inactive'}
                            </Button>
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {formatDate(Partner.createdAt)}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-2">
                              <TooltipProvider>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button variant="ghost" size="sm" asChild>
                                      <Link href={`/dashboard/partners/${Partner._id}`} aria-label={`View ${Partner.name}`}>
                                        <Eye className="h-4 w-4" />
                                      </Link>
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent>Quick View</TooltipContent>
                                </Tooltip>
                              </TooltipProvider>
                              
                              {canEdit && (
                                <>
                                  <TooltipProvider>
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <Button variant="ghost" size="sm" asChild>
                                          <Link href={`/dashboard/partners/${Partner._id}/edit`} aria-label={`Edit ${Partner.name}`}>
                                            <Edit className="h-4 w-4" />
                                          </Link>
                                        </Button>
                                      </TooltipTrigger>
                                      <TooltipContent>Edit Partner</TooltipContent>
                                    </Tooltip>
                                  </TooltipProvider>

                                  <TooltipProvider>
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <Button 
                                          aria-label={`Delete ${Partner.name}`}
                                          variant="ghost" 
                                          size="sm"
                                          onClick={() => setPartnerToDelete(Partner._id)}
                                        >
                                          <Trash2 className="h-4 w-4 text-destructive" />
                                        </Button>
                                      </TooltipTrigger>
                                      <TooltipContent>Delete Partner</TooltipContent>
                                    </Tooltip>
                                  </TooltipProvider>
                                </>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                {/* Mobile Card View */}
                <div className="md:hidden p-4 space-y-3">
                  {Partners.map((Partner) => (
                    <Card key={Partner._id} className="p-4 shadow-sm hover:shadow-md transition-shadow">
                      <div className="flex items-start justify-between mb-3">
                        <div className="flex items-start gap-3 flex-1">
                          <input
                            type="checkbox"
                            aria-label={`Select ${Partner.name}`}
                            checked={selectedPartners.includes(Partner._id)}
                            onChange={() => toggleSelect(Partner._id)}
                            className="rounded border-input mt-1"
                          />
                          <div className="flex-1">
                            <h3 className="font-semibold text-foreground">{Partner.name}</h3>
                            <p className="text-sm text-muted-foreground">{Partner.email}</p>
                            <p className="text-sm text-muted-foreground">{Partner.phone}</p>
                          </div>
                        </div>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="sm" aria-label={`Actions for ${Partner.name}`}>
                              <MoreVertical className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => router.push(`/dashboard/partners/${Partner._id}`)}>
                              <Eye className="mr-2 h-4 w-4" /> View
                            </DropdownMenuItem>
                            {canEdit && (
                              <>
                                <DropdownMenuItem onClick={() => router.push(`/dashboard/partners/${Partner._id}/edit`)}>
                                  <Edit className="mr-2 h-4 w-4" /> Edit
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => handleStatusToggle(Partner._id, Partner.active)}>
                                  {Partner.active ? <X className="mr-2 h-4 w-4" /> : <Check className="mr-2 h-4 w-4" />}
                                  {Partner.active ? 'Deactivate' : 'Activate'}
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={() => setPartnerToDelete(Partner._id)} className="text-destructive">
                                  <Trash2 className="mr-2 h-4 w-4" /> Delete
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                      <div className="flex flex-wrap gap-2 mb-2">
                        <Badge variant="outline" className="capitalize text-xs">{Partner.partnerType}</Badge>
                        <Badge className={`text-xs ${Partner.active ? 'bg-success-subtle text-success' : 'bg-error-subtle text-error'}`}>
                          {Partner.active ? 'Active' : 'Inactive'}
                        </Badge>
                        {Partner.tags?.slice(0, 2).map(tag => (
                          <Badge key={tag} variant="secondary" className="text-xs">{tag}</Badge>
                        ))}
                      </div>
                      <p className="text-xs text-muted-foreground">Created: {formatDate(Partner.createdAt)}</p>
                    </Card>
                  ))}
                </div>
                
                {/* Pagination */}
                {pagination.pages > 1 && (
                  <div className="p-4 border-t">
                    <Pagination>
                      <PaginationContent>
                        <PaginationItem>
                          <PaginationPrevious 
                            onClick={() => handlePageChange(pagination.page - 1)}
                            className={pagination.page <= 1 ? 'pointer-events-none opacity-50' : 'cursor-pointer'}
                          />
                        </PaginationItem>
                        
                        {Array.from({ length: Math.min(5, pagination.pages) }).map((_, idx) => {
                          let pageNumber;
                          
                          if (pagination.pages <= 5) {
                            pageNumber = idx + 1;
                          } else if (pagination.page <= 3) {
                            pageNumber = idx + 1;
                          } else if (pagination.page >= pagination.pages - 2) {
                            pageNumber = pagination.pages - 4 + idx;
                          } else {
                            pageNumber = pagination.page - 2 + idx;
                          }
                          
                          return (
                            <PaginationItem key={pageNumber}>
                              <PaginationLink
                                onClick={() => handlePageChange(pageNumber)}
                                isActive={pagination.page === pageNumber}
                              >
                                {pageNumber}
                              </PaginationLink>
                            </PaginationItem>
                          );
                        })}
                        
                        <PaginationItem>
                          <PaginationNext 
                            onClick={() => handlePageChange(pagination.page + 1)}
                            className={pagination.page >= pagination.pages ? 'pointer-events-none opacity-50' : 'cursor-pointer'}
                          />
                        </PaginationItem>
                      </PaginationContent>
                    </Pagination>
                    
                    <div className="flex items-center justify-center mt-4">
                      <p className="text-sm text-muted-foreground">
                        Showing {(pagination.page - 1) * pagination.limit + 1}-{Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total}
                      </p>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="text-center py-16 px-4">
                <div className="mx-auto w-20 h-20 bg-primary/10 rounded-full flex items-center justify-center mb-4">
                  <Users className="h-10 w-10 text-primary" />
                </div>
                <h3 className="text-xl font-semibold text-foreground mb-2">
                  {searchTerm || filters.type || filters.active !== undefined 
                    ? 'No Partners found'
                    : 'No Partners yet'
                  }
                </h3>
                <p className="text-sm text-muted-foreground mb-6 max-w-md mx-auto">
                  {searchTerm || filters.type || filters.active !== undefined 
                    ? 'Try adjusting your search or filters to find what you\'re looking for.'
                    : 'Get started by adding your first Partner or import multiple Partners from a CSV file.'
                  }
                </p>
                {canEdit && (
                  <div className="flex gap-3 justify-center">
                    <Button size="lg" asChild>
                      <Link href="/dashboard/partners/create">
                        <Plus className="mr-2 h-4 w-4" /> Add Partner
                      </Link>
                    </Button>
                    {!searchTerm && !filters.type && filters.active === undefined && (
                      <Button size="lg" variant="outline" onClick={() => setImportModalOpen(true)}>
                        <Upload className="mr-2 h-4 w-4" /> Import
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      </PageShell>
      
      <ConfirmActionDialog
        open={!!PartnerToDelete}
        onOpenChange={(open) => !open && setPartnerToDelete(null)}
        title="Delete this partner?"
        description="This cannot be undone. A partner linked to projects cannot be deleted — deactivate it instead."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => { if (PartnerToDelete) await handleDelete(PartnerToDelete); }}
      />

      <ConfirmActionDialog
        open={confirmBulkDelete}
        onOpenChange={setConfirmBulkDelete}
        title={`Delete ${selectedPartners.length} partner${selectedPartners.length === 1 ? '' : 's'}?`}
        description="This cannot be undone. Partners linked to projects are skipped."
        confirmLabel="Delete"
        destructive
        onConfirm={handleBulkDelete}
      />

      {/* Import Modal */}
      <Dialog open={importModalOpen} onOpenChange={setImportModalOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Import Partners</DialogTitle>
            <DialogDescription>
              Import Partners from a CSV file. Download our template for the correct format.
            </DialogDescription>
          </DialogHeader>
          
          <div className="space-y-4">
            <Alert>
              <Info className="h-4 w-4" />
              <AlertDescription>
                Import Partners from a CSV file. Download our template for the correct format.
              </AlertDescription>
            </Alert>
            
            <Button
              variant="outline"
              onClick={downloadCSVTemplate}
              className="w-full"
            >
              <FileText className="mr-2 h-4 w-4" /> Download CSV Template
            </Button>
            
            <Card className="border-2 border-dashed border-muted-foreground/25">
              <CardContent className="pt-6">
                {!importFile ? (
                  <div className="text-center">
                    <Upload className="mx-auto h-12 w-12 text-muted-foreground" />
                    <p className="mt-2 text-sm text-muted-foreground">
                      Drag and drop your CSV file here, or{' '}
                      <label className="text-primary hover:underline cursor-pointer">
                        browse
                        <input
                          type="file"
                          accept=".csv"
                          className="hidden"
                          onChange={handleFileSelect}
                          disabled={importProcessing}
                        />
                      </label>
                      {' '}to select a file
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">CSV files only, max 1MB</p>
                  </div>
                ) : (
                  <div className="flex items-center justify-between">
                    <div className="flex items-center">
                      <FileText className="h-8 w-8 text-primary mr-3" />
                      <div>
                        <p className="text-sm font-medium text-foreground">{importFile.name}</p>
                        <p className="text-xs text-muted-foreground">{Math.round(importFile.size / 1024)} KB</p>
                      </div>
                    </div>
                    {!importProcessing && (
                      <Button 
                        aria-label="Remove selected file"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setImportFile(null);
                          setImportResults(null);
                        }}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
            
            {/* Import Results */}
            {importResults && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Import Results</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Total rows:</span>
                      <span className="font-medium text-foreground">{importResults.total}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Successfully imported:</span>
                      <span className="font-medium text-success">{importResults.success}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Errors:</span>
                      <span className="font-medium text-destructive">{importResults.errors.length}</span>
                    </div>
                    
                    {importResults.errors.length > 0 && (
                      <div className="mt-4">
                        <p className="text-sm font-medium mb-2 text-foreground">Error details:</p>
                        <div className="max-h-40 overflow-y-auto border border-border rounded-md">
                          {importResults.errors.map((error, index) => (
                            <div key={index} className="px-3 py-2 text-sm border-b border-border last:border-b-0 bg-card">
                              <span className="font-medium text-foreground">Row {error.row}:</span> 
                              <span className="text-muted-foreground ml-2">{error.message}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
          
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                if (!importProcessing) {
                  setImportModalOpen(false);
                  setImportFile(null);
                  setImportResults(null);
                }
              }}
              disabled={importProcessing}
            >
              Cancel
            </Button>
            <Button
              onClick={importPartners}
              disabled={!importFile || importProcessing}
            >
              {importProcessing ? (
                <>
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                  Processing...
                </>
              ) : (
                <>
                  <Upload className="mr-2 h-4 w-4" /> Import Partners
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
