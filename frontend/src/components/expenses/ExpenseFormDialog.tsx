"use client";

import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';
import { toast } from '@/components/ui/use-toast';
import { formatINR, todayInputValue, toDateInputValue } from '@/lib/format';
import expenseAPI, { EXPENSE_CATEGORIES, type Expense, type ExpenseCategory, type ExpenseTargets } from '@/lib/api/expenseAPI';

interface LineState { description: string; quantity: string; unitAmount: string }

const NONE = '__none__';
const blankLine = (): LineState => ({ description: '', quantity: '1', unitAmount: '' });

const errorMessage = (error: unknown, fallback: string): string => {
  const e = error as { response?: { data?: { message?: string } }; message?: string } | undefined;
  return e?.response?.data?.message || e?.message || fallback;
};

const label = (c: string) => c.charAt(0).toUpperCase() + c.slice(1);

/** Create or edit a draft expense. */
export default function ExpenseFormDialog({ open, onOpenChange, expense, onSaved }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A draft to edit; absent to create. */
  expense?: Expense | null;
  onSaved: (expense: Expense) => void;
}) {
  const [targets, setTargets] = useState<ExpenseTargets>({ budgets: [], projects: [] });
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('procurement');
  const [vendor, setVendor] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [expenseDate, setExpenseDate] = useState(todayInputValue());
  const [project, setProject] = useState(NONE);
  const [budget, setBudget] = useState(NONE);
  const [description, setDescription] = useState('');
  const [lines, setLines] = useState<LineState[]>([blankLine()]);
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    expenseAPI.targets()
      .then(setTargets)
      .catch((error) => toast({ title: 'Could not load projects and budgets', description: errorMessage(error, ''), variant: 'destructive' }));
    setTitle(expense?.title ?? '');
    setCategory(expense?.category ?? 'procurement');
    setVendor(expense?.vendor ?? '');
    setInvoiceNumber(expense?.invoiceNumber ?? '');
    setExpenseDate(expense?.expenseDate ? toDateInputValue(expense.expenseDate) : todayInputValue());
    setProject(expense?.project?._id ?? NONE);
    setBudget(expense?.budget?._id ?? NONE);
    setDescription(expense?.description ?? '');
    setLines(expense?.lineItems?.length
      ? expense.lineItems.map((l) => ({ description: l.description, quantity: String(l.quantity), unitAmount: String(l.unitPaise / 100) }))
      : [blankLine()]);
    setFiles([]);
  }, [open, expense]);

  const parsed = lines.map((l) => ({ description: l.description.trim(), quantity: Number(l.quantity), unitAmount: Number(l.unitAmount) }));
  const linesValid = parsed.length > 0 && parsed.every((l) => l.description && l.quantity > 0 && Number.isFinite(l.unitAmount) && l.unitAmount >= 0);
  const total = parsed.reduce((t, l) => t + (Number.isFinite(l.quantity * l.unitAmount) ? l.quantity * l.unitAmount : 0), 0);
  const valid = !!title.trim() && linesValid && total > 0 && (project !== NONE || budget !== NONE);

  const setLine = (i: number, patch: Partial<LineState>) => setLines((prev) => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const save = async () => {
    if (!valid) return;
    setSaving(true);
    try {
      const draft = {
        title: title.trim(),
        category,
        vendor: vendor.trim() || undefined,
        invoiceNumber: invoiceNumber.trim() || undefined,
        expenseDate,
        description: description.trim() || undefined,
        project: project === NONE ? undefined : project,
        budget: budget === NONE ? undefined : budget,
        lineItems: parsed,
      };
      const saved = expense ? await expenseAPI.update(expense._id, draft, files) : await expenseAPI.create(draft, files);
      toast({ title: expense ? 'Draft updated' : 'Draft saved', description: 'Submit it when it is ready for approval.' });
      onSaved(saved);
      onOpenChange(false);
    } catch (error) {
      toast({ title: 'Could not save the expense', description: errorMessage(error, ''), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{expense ? 'Edit expense' : 'New expense'}</DialogTitle>
          <DialogDescription>
            Company spend charged to a project or budget, such as a vendor invoice. If you paid out of your own pocket, file a reimbursement instead.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <Label htmlFor="exp-title">Title</Label>
              <Input id="exp-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div>
              <Label>Category</Label>
              <Select value={category} onValueChange={(v) => setCategory(v as ExpenseCategory)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {EXPENSE_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{label(c)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="exp-date">Date</Label>
              <Input id="exp-date" type="date" value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="exp-vendor">Vendor</Label>
              <Input id="exp-vendor" value={vendor} maxLength={200} onChange={(e) => setVendor(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="exp-invoice">Invoice number</Label>
              <Input id="exp-invoice" value={invoiceNumber} maxLength={100} onChange={(e) => setInvoiceNumber(e.target.value)} />
            </div>
            <div>
              <Label>Project</Label>
              <Select value={project} onValueChange={setProject}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No project</SelectItem>
                  {targets.projects.map((p) => <SelectItem key={p._id} value={p._id}>{p.name ?? p._id}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Budget</Label>
              <Select value={budget} onValueChange={setBudget}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No budget</SelectItem>
                  {targets.budgets.map((b) => (
                    <SelectItem key={b._id} value={b._id}>
                      {b.name || `Budget ${b.fiscalYear ?? ''}`} — {formatINR(b.totalAmount ?? 0)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {project === NONE && budget === NONE && (
            <p className="text-xs text-destructive">Charge the expense to a project, a budget, or both.</p>
          )}

          <div className="space-y-2">
            <Label>Line items</Label>
            {lines.map((line, i) => (
              <div key={i} className="grid grid-cols-12 gap-2 items-end">
                <div className="col-span-12 sm:col-span-6">
                  <Input aria-label={`Line ${i + 1} description`} placeholder="Description" value={line.description} onChange={(e) => setLine(i, { description: e.target.value })} />
                </div>
                <div className="col-span-4 sm:col-span-2">
                  <Input aria-label={`Line ${i + 1} quantity`} type="number" min={0.01} step="0.01" value={line.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />
                </div>
                <div className="col-span-6 sm:col-span-3">
                  <Input aria-label={`Line ${i + 1} unit amount in rupees`} type="number" min={0} step="0.01" placeholder="Unit ₹" value={line.unitAmount} onChange={(e) => setLine(i, { unitAmount: e.target.value })} />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((prev) => prev.filter((_, j) => j !== i))}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
            <div className="flex items-center justify-between">
              <Button type="button" variant="outline" size="sm" onClick={() => setLines((prev) => [...prev, blankLine()])} disabled={lines.length >= 50}>
                <Plus className="h-4 w-4 mr-1" />Add line
              </Button>
              <p className="text-sm">Total <strong>{formatINR(total, { decimals: 2 })}</strong></p>
            </div>
          </div>

          <div>
            <Label htmlFor="exp-description">Notes</Label>
            <Textarea id="exp-description" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="exp-receipts">Invoices and receipts</Label>
            <Input id="exp-receipts" type="file" multiple accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 5))} />
            {!!expense?.receipts?.length && <p className="text-xs text-muted-foreground mt-1">{expense.receipts.length} file(s) already attached; new files are added.</p>}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <SubmitButton type="button" pending={saving} disabled={!valid} onClick={save}>Save draft</SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
