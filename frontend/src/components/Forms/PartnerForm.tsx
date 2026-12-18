import { useState, useEffect } from 'react';
import { Partner, PartnerInput } from '@/lib/api/index';
import { PARTNER_CATEGORIES } from '@/lib/api/partnersAPI';
import { Button } from '@/components/ui/button';
import { SubmitButton } from '@/components/ui/submit-button';

interface PartnerFormProps {
  initialData?: Partner;
  onSubmit: (data: PartnerInput) => void;
  onCancel: () => void;
  isSubmitting?: boolean;
}

export default function PartnerForm({ 
  initialData, 
  onSubmit, 
  onCancel,
  isSubmitting = false
}: PartnerFormProps) {
  const [formData, setFormData] = useState<PartnerInput>({
    name: '',
    email: '',
    phone: '',
    address: {
      street: '',
      city: '',
      state: '',
      zipCode: '',
      country: '',
    },
    partnerType: 'regular',
    category: '' as PartnerInput['category'],
    panNumber: '',
    gstNumber: '',
    active: true,
  });
  
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [showAdditionalFields, setShowAdditionalFields] = useState(false);

  useEffect(() => {
    if (initialData) {
      // Only the editable fields: counters and timestamps are the server's.
      setFormData({
        name: initialData.name ?? '',
        email: initialData.email ?? '',
        phone: initialData.phone ?? '',
        address: {
          street: initialData.address?.street ?? '',
          city: initialData.address?.city ?? '',
          state: initialData.address?.state ?? '',
          zipCode: initialData.address?.zipCode ?? '',
          country: initialData.address?.country ?? '',
        },
        contactPerson: initialData.contactPerson,
        designation: initialData.designation,
        partnerType: initialData.partnerType,
        category: initialData.category,
        panNumber: initialData.panNumber,
        gstNumber: initialData.gstNumber,
        taxId: initialData.taxId,
        creditLimit: initialData.creditLimit,
        notes: initialData.notes,
        active: initialData.active,
        tags: initialData.tags,
      });
      setShowAdditionalFields(!!initialData.taxId || !!initialData.creditLimit || !!initialData.notes);
    }
  }, [initialData]);

  const validateForm = (): boolean => {
    const newErrors: Record<string, string> = {};
    
    if (!formData.name.trim()) {
      newErrors.name = 'Name is required';
    }
    
    if (!formData.email.trim()) {
      newErrors.email = 'Email is required';
    } else if (!/\S+@\S+\.\S+/.test(formData.email)) {
      newErrors.email = 'Email is invalid';
    }
    
    if (!formData.phone.trim()) {
      newErrors.phone = 'Phone is required';
    }

    if (!formData.category) {
      newErrors.category = 'Category is required';
    }
    
    if (!formData.address.street.trim()) {
      newErrors['address.street'] = 'Street is required';
    }
    
    if (!formData.address.city.trim()) {
      newErrors['address.city'] = 'City is required';
    }
    
    if (!formData.address.state.trim()) {
      newErrors['address.state'] = 'State is required';
    }
    
    if (!formData.address.zipCode.trim()) {
      newErrors['address.zipCode'] = 'Zip Code is required';
    }
    
    if (!formData.address.country.trim()) {
      newErrors['address.country'] = 'Country is required';
    }
    
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    
    if (name.includes('.')) {
      const [parent, child] = name.split('.');
      if (parent === 'address') {
        setFormData((prev) => ({
          ...prev,
          address: {
            ...prev.address,
            [child]: value,
          },
        }));
      }
    } else {
      setFormData((prev) => ({
        ...prev,
        [name]: value,
      }));
    }
  };

  const handleSubmit = () => {
    if (validateForm()) {
      onSubmit(formData);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div>
          <h3 className="text-lg font-medium mb-4 text-foreground">Basic Information</h3>
          
          <div className="space-y-4">
            <div>
              <label htmlFor="name" className="block text-sm font-medium text-foreground mb-1">
                Name *
              </label>
              <input
                type="text"
                id="name"
                name="name"
                className={`w-full px-4 py-2 border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring ${
                  errors.name ? 'border-error' : 'border-input'
                }`}
                value={formData.name}
                onChange={handleChange}
                disabled={isSubmitting}
              />
              {errors.name && <p className="text-error text-xs mt-1">{errors.name}</p>}
            </div>
            
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-foreground mb-1">
                Email *
              </label>
              <input
                type="email"
                id="email"
                name="email"
                className={`w-full px-4 py-2 border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring ${
                  errors.email ? 'border-error' : 'border-input'
                }`}
                value={formData.email}
                onChange={handleChange}
                disabled={isSubmitting}
              />
              {errors.email && <p className="text-error text-xs mt-1">{errors.email}</p>}
            </div>
            
            <div>
              <label htmlFor="phone" className="block text-sm font-medium text-foreground mb-1">
                Phone *
              </label>
              <input
                type="text"
                id="phone"
                name="phone"
                className={`w-full px-4 py-2 border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring ${
                  errors.phone ? 'border-error' : 'border-input'
                }`}
                value={formData.phone}
                onChange={handleChange}
                disabled={isSubmitting}
              />
              {errors.phone && <p className="text-error text-xs mt-1">{errors.phone}</p>}
            </div>

            <div>
              <label htmlFor="contactPerson" className="block text-sm font-medium text-foreground mb-1">
                Contact Person Name
              </label>
              <input
                type="text"
                id="contactPerson"
                name="contactPerson"
                maxLength={100}
                className="w-full px-4 py-2 border border-input rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                value={formData.contactPerson || ''}
                onChange={handleChange}
                disabled={isSubmitting}
              />
            </div>

            <div>
              <label htmlFor="designation" className="block text-sm font-medium text-foreground mb-1">
                Designation
              </label>
              <input
                type="text"
                id="designation"
                name="designation"
                maxLength={100}
                className="w-full px-4 py-2 border border-input rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                value={formData.designation || ''}
                onChange={handleChange}
                disabled={isSubmitting}
              />
            </div>

            <div>
              <label htmlFor="PartnerType" className="block text-sm font-medium text-foreground mb-1">
                Partner Type *
              </label>
              <select
                id="PartnerType"
                name="partnerType"
                className="w-full px-4 py-2 border border-input rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                value={formData.partnerType}
                onChange={handleChange}
                disabled={isSubmitting}
              >
                <option value="regular">Regular</option>
                <option value="vip">VIP</option>
              </select>
            </div>

            <div>
              <label htmlFor="category" className="block text-sm font-medium text-foreground mb-1">
                Category *
              </label>
              <select
                id="category"
                name="category"
                className={`w-full px-4 py-2 border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring ${errors.category ? 'border-error' : 'border-input'}`}
                value={formData.category || ''}
                onChange={handleChange}
                disabled={isSubmitting}
                required
              >
                <option value="">Select a category</option>
                {PARTNER_CATEGORIES.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
              {errors.category && <p className="text-error text-xs mt-1">{errors.category}</p>}
            </div>
            
            <div className="flex items-center">
              <input
                type="checkbox"
                id="active"
                name="active"
                className="h-4 w-4 accent-primary focus:ring-ring border-border rounded"
                checked={formData.active === undefined ? true : formData.active}
                onChange={(e) => {
                  setFormData((prev) => ({
                    ...prev,
                    active: e.target.checked,
                  }));
                }}
                disabled={isSubmitting}
              />
              <label htmlFor="active" className="ml-2 block text-sm text-foreground">
                Active
              </label>
            </div>
          </div>
        </div>
        
        <div>
          <h3 className="text-lg font-medium mb-4 text-foreground">Address</h3>
          
          <div className="space-y-4">
            <div>
              <label htmlFor="address.street" className="block text-sm font-medium text-foreground mb-1">
                Street *
              </label>
              <input
                type="text"
                id="address.street"
                name="address.street"
                className={`w-full px-4 py-2 border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring ${
                  errors['address.street'] ? 'border-error' : 'border-input'
                }`}
                value={formData.address.street}
                onChange={handleChange}
                disabled={isSubmitting}
              />
              {errors['address.street'] && (
                <p className="text-error text-xs mt-1">{errors['address.street']}</p>
              )}
            </div>
            
            <div>
              <label htmlFor="address.city" className="block text-sm font-medium text-foreground mb-1">
                City *
              </label>
              <input
                type="text"
                id="address.city"
                name="address.city"
                className={`w-full px-4 py-2 border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring ${
                  errors['address.city'] ? 'border-error' : 'border-input'
                }`}
                value={formData.address.city}
                onChange={handleChange}
                disabled={isSubmitting}
              />
              {errors['address.city'] && (
                <p className="text-error text-xs mt-1">{errors['address.city']}</p>
              )}
            </div>
            
            <div>
              <label htmlFor="address.state" className="block text-sm font-medium text-foreground mb-1">
                State/Province *
              </label>
              <input
                type="text"
                id="address.state"
                name="address.state"
                className={`w-full px-4 py-2 border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring ${
                  errors['address.state'] ? 'border-error' : 'border-input'
                }`}
                value={formData.address.state}
                onChange={handleChange}
                disabled={isSubmitting}
              />
              {errors['address.state'] && (
                <p className="text-error text-xs mt-1">{errors['address.state']}</p>
              )}
            </div>
            
            <div>
              <label htmlFor="address.zipCode" className="block text-sm font-medium text-foreground mb-1">
                Zip/Postal Code *
              </label>
              <input
                type="text"
                id="address.zipCode"
                name="address.zipCode"
                className={`w-full px-4 py-2 border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring ${
                  errors['address.zipCode'] ? 'border-error' : 'border-input'
                }`}
                value={formData.address.zipCode}
                onChange={handleChange}
                disabled={isSubmitting}
              />
              {errors['address.zipCode'] && (
                <p className="text-error text-xs mt-1">{errors['address.zipCode']}</p>
              )}
            </div>
            
            <div>
              <label htmlFor="address.country" className="block text-sm font-medium text-foreground mb-1">
                Country *
              </label>
              <input
                type="text"
                id="address.country"
                name="address.country"
                className={`w-full px-4 py-2 border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring ${
                  errors['address.country'] ? 'border-error' : 'border-input'
                }`}
                value={formData.address.country}
                onChange={handleChange}
                disabled={isSubmitting}
              />
              {errors['address.country'] && (
                <p className="text-error text-xs mt-1">{errors['address.country']}</p>
              )}
            </div>
          </div>
        </div>
      </div>
      
      <div>
        <button
          type="button"
          className="text-primary hover:underline font-medium"
          aria-expanded={showAdditionalFields}
          onClick={() => setShowAdditionalFields(!showAdditionalFields)}
        >
          {showAdditionalFields ? 'Hide' : 'Show'} Additional Information
        </button>
      </div>
      
      {showAdditionalFields && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <div className="space-y-4">
              <div>
                <label htmlFor="panNumber" className="block text-sm font-medium text-foreground mb-1">
                  PAN Number
                </label>
                <input
                  type="text"
                  id="panNumber"
                  name="panNumber"
                  className="w-full px-4 py-2 border border-input rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring uppercase"
                  value={formData.panNumber || ''}
                  onChange={handleChange}
                  disabled={isSubmitting}
                  placeholder="ABCDE1234F"
                />
              </div>

              <div>
                <label htmlFor="gstNumber" className="block text-sm font-medium text-foreground mb-1">
                  GST Number
                </label>
                <input
                  type="text"
                  id="gstNumber"
                  name="gstNumber"
                  className="w-full px-4 py-2 border border-input rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring uppercase"
                  value={formData.gstNumber || ''}
                  onChange={handleChange}
                  disabled={isSubmitting}
                  placeholder="22ABCDE1234F1Z5"
                />
              </div>

              <div>
                <label htmlFor="taxId" className="block text-sm font-medium text-foreground mb-1">
                  Tax ID
                </label>
                <input
                  type="text"
                  id="taxId"
                  name="taxId"
                  className="w-full px-4 py-2 border border-input rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  value={formData.taxId || ''}
                  onChange={handleChange}
                  disabled={isSubmitting}
                />
              </div>
              
              <div>
                <label htmlFor="creditLimit" className="block text-sm font-medium text-foreground mb-1">
                  Credit Limit
                </label>
                <input
                  type="number"
                  id="creditLimit"
                  name="creditLimit"
                  className="w-full px-4 py-2 border border-input rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  value={formData.creditLimit || ''}
                  onChange={handleChange}
                  disabled={isSubmitting}
                />
              </div>
            </div>
          </div>
          
          <div>
            <div className="space-y-4">
              <div>
                <label htmlFor="tags" className="block text-sm font-medium text-foreground mb-1">
                  Tags (comma separated)
                </label>
                <input
                  type="text"
                  id="tags"
                  name="tags"
                  className="w-full px-4 py-2 border border-input rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  value={formData.tags ? formData.tags.join(', ') : ''}
                  onChange={(e) => {
                    const tagsValue = e.target.value;
                    const tagsArray = tagsValue
                      .split(',')
                      .map((tag) => tag.trim())
                      .filter((tag) => tag !== '');
                    
                    setFormData((prev) => ({
                      ...prev,
                      tags: tagsArray.length > 0 ? tagsArray : undefined,
                    }));
                  }}
                  disabled={isSubmitting}
                />
              </div>
              
              <div>
                <label htmlFor="notes" className="block text-sm font-medium text-foreground mb-1">
                  Notes
                </label>
                <textarea
                  id="notes"
                  name="notes"
                  rows={3}
                  className="w-full px-4 py-2 border border-input rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  value={formData.notes || ''}
                  onChange={handleChange}
                  disabled={isSubmitting}
                ></textarea>
              </div>
            </div>
          </div>
        </div>
      )}
      
      <div className="flex justify-end gap-4">
        <Button type="button" variant="outline" onClick={onCancel} disabled={isSubmitting}>
          Cancel
        </Button>
        <SubmitButton type="button" onClick={handleSubmit} pending={isSubmitting} pendingText="Saving…">
          Save
        </SubmitButton>
      </div>
    </div>
  );
}
