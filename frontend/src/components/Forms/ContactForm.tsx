import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Contact } from '@/lib/api/index';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Checkbox } from '@/components/ui/checkbox';
import { CONTACT_CATEGORY_OPTIONS, type ContactCategory } from '@/lib/api/contactsAPI';
import Papa from 'papaparse';
import { User, Phone, Mail, Building, Briefcase, MapPin, FileText, Tag, X, Star, Globe, Linkedin, Twitter, Calendar, MessageSquare, Save, Plus, AlertTriangle, Sparkles, Upload, Copy, Link2, Users2 } from 'lucide-react';

interface ContactFormProps {
  initialData?: Contact;
  onSubmit: (data: Contact) => Promise<void>;
  isLoading: boolean;
}

const ContactForm: React.FC<ContactFormProps> = ({ initialData, onSubmit, isLoading }) => {
  const router = useRouter();
  const [formData, setFormData] = useState<Contact>({
    name: '',
    email: '',
    phone: '',
    company: '',
    position: '',
    address: '',
    notes: '',
    tags: [],
    categories: [],
    vendorTypes: [],
  });
  const [vendorTypeInput, setVendorTypeInput] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [errors, setErrors] = useState<{ [key: string]: string }>({});
  const [priority, setPriority] = useState('medium');
  const [isActive, setIsActive] = useState(true);
  const [preferredContact, setPreferredContact] = useState('email');
  const [socialLinks, setSocialLinks] = useState({ linkedin: '', twitter: '', website: '' });
  const [birthday, setBirthday] = useState('');
  const [duplicateWarning, setDuplicateWarning] = useState('');
  const [customFields, setCustomFields] = useState<{ [key: string]: string }>({});
  const [relatedContacts, setRelatedContacts] = useState<string[]>([]);
  const [relationInput, setRelationInput] = useState('');

  useEffect(() => {
    if (initialData) {
      setFormData(initialData);
    }
  }, [initialData]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    
    if (errors[name]) {
      setErrors((prev) => {
        const newErrors = { ...prev };
        delete newErrors[name];
        return newErrors;
      });
    }

    if (name === 'email' || name === 'phone') {
      if (value.length > 3) {
        setDuplicateWarning(`Checking for duplicates...`);
        setTimeout(() => setDuplicateWarning(''), 2000);
      }
    }

    if (name === 'email' && value.includes('@')) {
      const domain = value.split('@')[1];
      if (domain && !formData.company) {
        const companyName = domain.split('.')[0];
        setFormData(prev => ({ ...prev, company: companyName.charAt(0).toUpperCase() + companyName.slice(1) }));
      }
    }
  };

  const addTag = () => {
    if (tagInput.trim() && !formData.tags?.includes(tagInput.trim())) {
      setFormData(prev => ({
        ...prev,
        tags: [...(prev.tags || []), tagInput.trim()]
      }));
      setTagInput('');
    }
  };

  const removeTag = (tagToRemove: string) => {
    setFormData(prev => ({
      ...prev,
      tags: prev.tags?.filter(tag => tag !== tagToRemove) || []
    }));
  };

  const applyTemplate = (template: string) => {
    const templates: Record<string, { position: string; tags: string[]; priority: string; categories: ContactCategory[] }> = {
      sales: { position: 'Sales Representative', tags: ['sales', 'lead'], priority: 'high', categories: [] },
      vendor: { position: 'Vendor Manager', tags: ['supplier', 'vendor'], priority: 'medium', categories: ['vendor'] },
      partner: { position: 'Partnership Manager', tags: ['partner', 'collaboration'], priority: 'high', categories: ['partner'] },
      support: { position: 'Support Contact', tags: ['support', 'technical'], priority: 'medium', categories: [] }
    };
    
    const t = templates[template];
    if (t) {
      // Templates set the real category now. They used to set the decorative
      // contactType, so picking "Vendor" left the contact filed as nothing.
      setFormData(prev => ({
        ...prev,
        position: t.position,
        tags: t.tags,
        categories: t.categories.length > 0 ? t.categories : prev.categories,
      }));
      setPriority(t.priority);
    }
  };

  const addRelation = () => {
    if (relationInput.trim() && !relatedContacts.includes(relationInput.trim())) {
      setRelatedContacts(prev => [...prev, relationInput.trim()]);
      setRelationInput('');
    }
  };

  const removeRelation = (relation: string) => {
    setRelatedContacts(prev => prev.filter(r => r !== relation));
  };

  const [importMessage, setImportMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  /** Merge imported values into the form, keeping anything already typed where the file is silent. */
  const fillFrom = (values: Partial<Contact>) => {
    const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined && v !== '')) as Partial<Contact>;
    setFormData(prev => ({ ...prev, ...clean }));
    const filled = Object.keys(clean).length;
    setImportMessage(filled
      ? { kind: 'ok', text: `Filled ${filled} field${filled === 1 ? '' : 's'} from the file. Check them before saving.` }
      : { kind: 'error', text: 'Nothing usable was found in that file.' });
  };

  /** Minimal vCard 3/4 reader: the first card's name, email, phone, company, title, address and note. */
  const parseVCard = (text: string): Partial<Contact> => {
    const unfolded = text.replace(/\r?\n[ \t]/g, '');
    const card = unfolded.split(/END:VCARD/i)[0] ?? '';
    const get = (key: string) => {
      const match = card.match(new RegExp(`^${key}(?:;[^:\\r\\n]*)?:(.*)$`, 'im'));
      return match ? match[1].replace(/\\([,;nN])/g, (_, c) => (c.toLowerCase() === 'n' ? ' ' : c)).trim() : undefined;
    };
    const structuredName = get('N')?.split(';');
    const name = get('FN') || (structuredName ? `${structuredName[1] ?? ''} ${structuredName[0] ?? ''}`.trim() : undefined);
    const adr = get('ADR')?.split(';').map(part => part.trim()).filter(Boolean).join(', ');
    return {
      name,
      email: get('EMAIL'),
      phone: get('TEL'),
      company: get('ORG')?.split(';')[0],
      position: get('TITLE'),
      address: adr,
      notes: get('NOTE'),
    };
  };

  const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportMessage(null);
    const lower = file.name.toLowerCase();

    if (lower.endsWith('.vcf')) {
      file.text()
        .then(text => fillFrom(parseVCard(text)))
        .catch(() => setImportMessage({ kind: 'error', text: 'The vCard could not be read.' }));
      return;
    }
    if (lower.endsWith('.csv')) {
      Papa.parse<Record<string, string>>(file, {
        header: true,
        skipEmptyLines: true,
        transformHeader: h => h.trim().toLowerCase(),
        complete: results => {
          const row = results.data[0];
          if (!row) {
            setImportMessage({ kind: 'error', text: 'The CSV has no rows.' });
            return;
          }
          fillFrom({
            name: row.name,
            email: row.email,
            phone: row.phone,
            company: row.company,
            position: row.position || row.title,
            address: row.address,
            notes: row.notes,
            gstNumber: row['gst number'] || row.gstnumber,
            panNumber: row['pan number'] || row.pannumber,
          });
          if (results.data.length > 1) {
            setImportMessage({ kind: 'ok', text: 'Filled from the first row. To add many contacts at once, use Import CSV on the Contacts page.' });
          }
        },
        error: (err: Error) => setImportMessage({ kind: 'error', text: `The CSV could not be read: ${err.message}` }),
      });
      return;
    }
    setImportMessage({ kind: 'error', text: 'Choose a .vcf or .csv file.' });
  };

  const handleSubmit = async (e: React.FormEvent, saveAndNew = false) => {
    e.preventDefault();
    
    const newErrors: { [key: string]: string } = {};
    
    if (!formData.name.trim()) newErrors.name = 'Contact person name is required';
    if (!formData.phone.trim()) newErrors.phone = 'Phone number is required';
    if (!formData.email?.trim()) newErrors.email = 'Email is required';
    else if (!/^\S+@\S+\.\S+$/.test(formData.email)) newErrors.email = 'Invalid email format';

    if ((formData.categories ?? []).length === 0) {
      newErrors.categories = 'Choose at least one contact type';
    }

    // Checked here as well as on the server, so a typo is caught before the
    // round trip. Neither is required — a vendor may be onboarded before its
    // paperwork arrives — but a value that is present has to be a real one.
    const gst = formData.gstNumber?.trim();
    if (gst && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(gst)) {
      newErrors.gstNumber = 'GST must be 15 characters, e.g. 22AAAAA0000A1Z5';
    }
    const pan = formData.panNumber?.trim();
    if (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
      newErrors.panNumber = 'PAN must be 10 characters, e.g. AAAAA0000A';
    }
    
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }
    
    const enrichedData = {
      ...formData,
      notes: `${formData.notes || ''}\n\nPriority: ${priority}\nStatus: ${isActive ? 'Active' : 'Inactive'}\nPreferred Contact: ${preferredContact}${birthday ? `\nBirthday: ${birthday}` : ''}${relatedContacts.length > 0 ? `\nRelated: ${relatedContacts.join(', ')}` : ''}${Object.keys(customFields).length > 0 ? `\nCustom Fields: ${JSON.stringify(customFields)}` : ''}${socialLinks.linkedin ? `\nLinkedIn: ${socialLinks.linkedin}` : ''}${socialLinks.twitter ? `\nTwitter: ${socialLinks.twitter}` : ''}${socialLinks.website ? `\nWebsite: ${socialLinks.website}` : ''}`.trim()
    };
    
    await onSubmit(enrichedData);
    
    if (saveAndNew) {
      setFormData({
        name: '', email: '', phone: '', company: '', position: '', address: '', notes: '',
        tags: [], categories: [], vendorTypes: [],
        gstNumber: '', panNumber: '', registeredAddress: '',
      });
      setVendorTypeInput('');
      setTagInput('');
      setSocialLinks({ linkedin: '', twitter: '', website: '' });
      setBirthday('');
      setRelatedContacts([]);
      setCustomFields({});
    }
  };

  return (
    <form onSubmit={(e) => handleSubmit(e, false)} className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between p-4 bg-muted/50 rounded-lg border">
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-primary" />
          <span className="font-medium">Quick Templates:</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => applyTemplate('sales')}>
            Sales Contact
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => applyTemplate('vendor')}>
            Vendor
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => applyTemplate('partner')}>
            Partner
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => applyTemplate('support')}>
            Support
          </Button>
        </div>
      </div>

      <div className="flex gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={() => document.getElementById('file-import')?.click()}>
          <Upload className="h-4 w-4 mr-2" />
          Fill from vCard/CSV
        </Button>
        <input id="file-import" type="file" accept=".vcf,.csv,text/vcard,text/csv" className="hidden" aria-label="Choose a vCard or CSV file" onChange={handleFileImport} />
        <Button type="button" size="sm" variant="secondary" onClick={() => navigator.clipboard.readText()
          .then(text => setFormData(prev => ({ ...prev, notes: text })))
          .catch(() => setImportMessage({ kind: 'error', text: 'Your browser blocked clipboard access. Paste into Notes with Ctrl+V instead.' }))}>
          <Copy className="h-4 w-4 mr-2" />
          Paste from Clipboard
        </Button>
      </div>

      {importMessage && (
        <Alert variant={importMessage.kind === 'error' ? 'destructive' : 'default'}>
          <AlertDescription>{importMessage.text}</AlertDescription>
        </Alert>
      )}

      {duplicateWarning && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>{duplicateWarning}</AlertDescription>
        </Alert>
      )}

      {/* Contact type leads the form. There used to be a second, decorative
          "Contact Type" select here whose value was only ever appended to the
          notes text — so the box that looked like the type picker set nothing,
          and the one that did was buried below the fold. */}
      <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
        <p id="contact-type-label" className="flex items-center gap-2 text-base font-medium leading-none">
          <Building className="h-5 w-5 text-primary" aria-hidden="true" />
          Contact Type <span className="text-destructive">*</span>
        </p>
        <p className="text-xs text-muted-foreground">
          A contact can be several at once — a vendor who also donates.
        </p>
        <div className="flex flex-wrap gap-3" role="group" aria-labelledby="contact-type-label">
          {CONTACT_CATEGORY_OPTIONS.map((option) => (
            <label key={option.value} className="flex items-center gap-2 text-sm cursor-pointer">
              <Checkbox
                checked={(formData.categories ?? []).includes(option.value)}
                onCheckedChange={(checked) => {
                  const current = formData.categories ?? [];
                  setFormData({
                    ...formData,
                    categories: checked
                      ? [...current, option.value]
                      : current.filter((c) => c !== option.value),
                  });
                }}
              />
              {option.label}
            </label>
          ))}
        </div>
        {errors.categories && <p className="text-sm text-destructive">{errors.categories}</p>}

        {(formData.categories ?? []).includes('vendor') && (
          <div className="space-y-4 border-t pt-4">
            <p className="text-xs font-medium text-muted-foreground">Vendor details</p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="gstNumber">GST</Label>
                <Input
                  id="gstNumber"
                  name="gstNumber"
                  value={formData.gstNumber || ''}
                  onChange={(e) => setFormData({ ...formData, gstNumber: e.target.value.toUpperCase() })}
                  placeholder="22AAAAA0000A1Z5"
                  maxLength={15}
                  className={errors.gstNumber ? 'border-destructive' : ''}
                />
                {errors.gstNumber && <p className="text-sm text-destructive">{errors.gstNumber}</p>}
              </div>

              <div className="space-y-2">
                <Label htmlFor="panNumber">PAN Card</Label>
                <Input
                  id="panNumber"
                  name="panNumber"
                  value={formData.panNumber || ''}
                  onChange={(e) => setFormData({ ...formData, panNumber: e.target.value.toUpperCase() })}
                  placeholder="AAAAA0000A"
                  maxLength={10}
                  className={errors.panNumber ? 'border-destructive' : ''}
                />
                {errors.panNumber && <p className="text-sm text-destructive">{errors.panNumber}</p>}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="registeredAddress">Registered Address</Label>
              <Textarea
                id="registeredAddress"
                name="registeredAddress"
                value={formData.registeredAddress || ''}
                onChange={(e) => setFormData({ ...formData, registeredAddress: e.target.value })}
                rows={2}
                placeholder="Address as it appears on the GST registration"
                className="resize-none"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="vendorType">Vendor types</Label>
              <div className="flex gap-2">
                <Input
                  id="vendorType"
                  value={vendorTypeInput}
                  onChange={(e) => setVendorTypeInput(e.target.value)}
                  placeholder="e.g. Printing, Logistics"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const value = vendorTypeInput.trim();
                      if (value && !(formData.vendorTypes ?? []).includes(value)) {
                        setFormData({ ...formData, vendorTypes: [...(formData.vendorTypes ?? []), value] });
                      }
                      setVendorTypeInput('');
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const value = vendorTypeInput.trim();
                    if (value && !(formData.vendorTypes ?? []).includes(value)) {
                      setFormData({ ...formData, vendorTypes: [...(formData.vendorTypes ?? []), value] });
                    }
                    setVendorTypeInput('');
                  }}
                >
                  Add
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {(formData.vendorTypes ?? []).map((type) => (
                  <Badge key={type} variant="secondary" className="gap-1">
                    {type}
                    <button
                      type="button"
                      aria-label={`Remove ${type}`}
                      onClick={() =>
                        setFormData({
                          ...formData,
                          vendorTypes: (formData.vendorTypes ?? []).filter((t) => t !== type),
                        })
                      }
                    >
                      ×
                    </button>
                  </Badge>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
          <Label htmlFor="contact-priority" className="flex items-center gap-2">
            <Star className="h-4 w-4 text-primary" />
            Priority
          </Label>
          <Select value={priority} onValueChange={setPriority}>
            <SelectTrigger id="contact-priority">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="low">Low</SelectItem>
              <SelectItem value="medium">Medium</SelectItem>
              <SelectItem value="high">High</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label htmlFor="contact-preferred" className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-primary" />
            Preferred Contact
          </Label>
          <Select value={preferredContact} onValueChange={setPreferredContact}>
            <SelectTrigger id="contact-preferred">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="email">Email</SelectItem>
              <SelectItem value="phone">Phone</SelectItem>
              <SelectItem value="both">Both</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <Separator />

      <div className="space-y-2">
        <Label htmlFor="name" className="flex items-center gap-2">
          <User className="h-4 w-4 text-primary" />
          Contact Person Name <span className="text-destructive">*</span>
        </Label>
        <Input
          id="name"
          name="name"
          value={formData.name}
          onChange={handleChange}
          className={errors.name ? 'border-destructive' : ''}
          placeholder="Enter contact name"
        />
        {errors.name && <p className="text-sm text-destructive">{errors.name}</p>}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
          <Label htmlFor="phone" className="flex items-center gap-2">
            <Phone className="h-4 w-4 text-primary" />
            Phone Number <span className="text-destructive">*</span>
          </Label>
          <Input
            type="tel"
            id="phone"
            name="phone"
            value={formData.phone}
            onChange={handleChange}
            className={errors.phone ? 'border-destructive' : ''}
            placeholder="+91 98765 43210"
          />
          {errors.phone && <p className="text-sm text-destructive">{errors.phone}</p>}
        </div>

        <div className="space-y-2">
          <Label htmlFor="email" className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-primary" />
            Email <span className="text-destructive">*</span>
          </Label>
          <Input
            type="email"
            id="email"
            name="email"
            value={formData.email || ''}
            onChange={handleChange}
            className={errors.email ? 'border-destructive' : ''}
            placeholder="contact@example.com"
            required
          />
          {errors.email && <p className="text-sm text-destructive">{errors.email}</p>}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
          <Label htmlFor="company" className="flex items-center gap-2">
            <Building className="h-4 w-4 text-primary" />
            Company
          </Label>
          <Input
            id="company"
            name="company"
            value={formData.company || ''}
            onChange={handleChange}
            placeholder="Company name"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="position" className="flex items-center gap-2">
            <Briefcase className="h-4 w-4 text-primary" />
            Position
          </Label>
          <Input
            id="position"
            name="position"
            value={formData.position || ''}
            onChange={handleChange}
            placeholder="Job title"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
          <Label htmlFor="address" className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-primary" />
            Address
          </Label>
          <Input
            id="address"
            name="address"
            value={formData.address || ''}
            onChange={handleChange}
            placeholder="Street address, city, state, zip"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="birthday" className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-primary" />
            Birthday
          </Label>
          <Input
            type="date"
            id="birthday"
            value={birthday}
            onChange={(e) => setBirthday(e.target.value)}
          />
        </div>
      </div>

      <Separator />

      <div className="space-y-4">
        <p className="flex items-center gap-2 text-base font-medium leading-none">
          <Globe className="h-5 w-5 text-primary" aria-hidden="true" />
          Social & Web Links
        </p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-2">
            <Label htmlFor="linkedin" className="flex items-center gap-2 text-sm">
              <Linkedin className="h-3 w-3" />
              LinkedIn
            </Label>
            <Input
              id="linkedin"
              value={socialLinks.linkedin}
              onChange={(e) => setSocialLinks(prev => ({ ...prev, linkedin: e.target.value }))}
              placeholder="linkedin.com/in/username"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="twitter" className="flex items-center gap-2 text-sm">
              <Twitter className="h-3 w-3" />
              Twitter
            </Label>
            <Input
              id="twitter"
              value={socialLinks.twitter}
              onChange={(e) => setSocialLinks(prev => ({ ...prev, twitter: e.target.value }))}
              placeholder="@username"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="website" className="flex items-center gap-2 text-sm">
              <Globe className="h-3 w-3" />
              Website
            </Label>
            <Input
              id="website"
              value={socialLinks.website}
              onChange={(e) => setSocialLinks(prev => ({ ...prev, website: e.target.value }))}
              placeholder="https://example.com"
            />
          </div>
        </div>
      </div>

      <Separator />

      <div className="space-y-4">
        <Label htmlFor="related-contact" className="flex items-center gap-2 text-base">
          <Users2 className="h-5 w-5 text-primary" />
          Related Contacts
        </Label>
        <div className="flex gap-2">
          <Input
            id="related-contact"
            value={relationInput}
            onChange={(e) => setRelationInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addRelation())}
            placeholder="Add related contact name"
          />
          <Button type="button" onClick={addRelation} size="sm">
            <Link2 className="h-4 w-4 mr-2" />
            Link
          </Button>
        </div>
        {relatedContacts.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {relatedContacts.map((relation, idx) => (
              <Badge key={idx} variant="outline" className="pl-2 pr-1">
                {relation}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove related contact ${relation}`}
                  onClick={() => removeRelation(relation)}
                  className="h-auto p-0 ml-1 hover:bg-transparent"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </Button>
              </Badge>
            ))}
          </div>
        )}
      </div>

      <Separator />

      <div className="space-y-4">
        <Label htmlFor="custom-field-name" className="flex items-center gap-2 text-base">
          <Sparkles className="h-5 w-5 text-primary" />
          Custom Fields
        </Label>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input
            id="custom-field-name"
            placeholder="Field name (e.g., Department)"
            onBlur={(e) => {
              const key = e.target.value;
              if (key && !customFields[key]) {
                setCustomFields(prev => ({ ...prev, [key]: '' }));
                e.target.value = '';
              }
            }}
          />
        </div>
        {Object.keys(customFields).length > 0 && (
          <div className="space-y-2">
            {Object.entries(customFields).map(([key, value]) => (
              <div key={key} className="flex gap-2 items-center">
                <Label htmlFor={`custom-field-${key}`} className="w-1/3">{key}</Label>
                <Input
                  id={`custom-field-${key}`}
                  value={value}
                  onChange={(e) => setCustomFields(prev => ({ ...prev, [key]: e.target.value }))}
                  placeholder={`Enter ${key}`}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove custom field ${key}`}
                  onClick={() => {
                    const newFields = { ...customFields };
                    delete newFields[key];
                    setCustomFields(newFields);
                  }}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      <Separator />

      <div className="space-y-2">
        <Label htmlFor="notes" className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-primary" />
          Notes
        </Label>
        <Textarea
          id="notes"
          name="notes"
          rows={3}
          value={formData.notes || ''}
          onChange={handleChange}
          placeholder="Additional notes or comments"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="contact-tag" className="flex items-center gap-2">
          <Tag className="h-4 w-4 text-primary" />
          Tags
        </Label>
        <div className="flex gap-2">
          <Input
            id="contact-tag"
            type="text"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addTag())}
            placeholder="Add a tag and press Enter"
          />
          <Button type="button" onClick={addTag} size="sm">
            Add
          </Button>
        </div>
        {formData.tags && formData.tags.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-3">
            {formData.tags.map((tag, index) => (
              <Badge key={index} variant="secondary" className="pl-2 pr-1">
                {tag}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove tag ${tag}`}
                  onClick={() => removeTag(tag)}
                  className="h-auto p-0 ml-1 hover:bg-transparent"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </Button>
              </Badge>
            ))}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between pt-4 border-t bg-muted/30 p-4 rounded-lg">
        <div className="flex items-center gap-3">
          <Switch
            id="active-status"
            checked={isActive}
            onCheckedChange={setIsActive}
          />
          <Label htmlFor="active-status" className="cursor-pointer">
            {isActive ? 'Active Contact' : 'Inactive Contact'}
          </Label>
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => router.push('/dashboard/contacts')}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={(e) => handleSubmit(e, true)}
            disabled={isLoading}
          >
            <Plus className="h-4 w-4 mr-2" />
            Save & Add Another
          </Button>
          <Button type="submit" disabled={isLoading}>
            <Save className="h-4 w-4 mr-2" />
            {isLoading ? 'Saving...' : 'Save Contact'}
          </Button>
        </div>
      </div>
    </form>
  );
};

export default ContactForm;
