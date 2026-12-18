"use client";

import { useState, useEffect } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { AlertCircle, FileText, X } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import api from '@/lib/api';

interface PolicyBannerProps {
  teamMemberId: string;
}

export default function PolicyBanner({ teamMemberId }: PolicyBannerProps) {
  const [complianceStatus, setComplianceStatus] = useState<any>(null);
  const [isVisible, setIsVisible] = useState(true);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (teamMemberId) {
      checkCompliance();
    }
  }, [teamMemberId, pathname]);

  const checkCompliance = async () => {
    try {
      const response = await api.get(`/policies/compliance/${teamMemberId}`);
      setComplianceStatus(response.data);
    } catch {
      // The banner is a reminder only; My Policies shows the same status with its own error handling.
      setComplianceStatus(null);
    }
  };

  const handleViewPolicies = () => {
    router.push('/dashboard/policies');
  };

  if (!complianceStatus || !isVisible) return null;

  const { hasOverduePolicies, hasGracePeriodPolicies, hasOptionalPolicies, counts } = complianceStatus;

  // Don't show banner if no pending policies
  if (!hasOverduePolicies && !hasGracePeriodPolicies && !hasOptionalPolicies) {
    return null;
  }

  // Determine banner variant and message
  let variant: 'default' | 'destructive' = 'default';
  let message = '';
  let icon = <FileText className="h-4 w-4" />;

  if (hasOverduePolicies) {
    variant = 'destructive';
    message = `${counts.overdue} overdue ${counts.overdue === 1 ? 'policy' : 'policies'} require immediate attention!`;
    icon = <AlertCircle className="h-4 w-4" />;
  } else if (hasGracePeriodPolicies) {
    message = `${counts.mandatoryGrace} ${counts.mandatoryGrace === 1 ? 'policy' : 'policies'} pending acknowledgment.`;
    icon = <AlertCircle className="h-4 w-4" />;
  } else if (hasOptionalPolicies) {
    message = `${counts.optional} optional ${counts.optional === 1 ? 'policy' : 'policies'} available for review.`;
  }

  return (
    <div className="fixed top-0 left-0 right-0 z-50 p-4">
      <Alert variant={variant} className="shadow-lg">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            {icon}
            <AlertDescription className="font-medium">
              {message}
            </AlertDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button 
              size="sm" 
              variant={variant === 'destructive' ? 'secondary' : 'default'}
              onClick={handleViewPolicies}
            >
              View Policies
            </Button>
            <Button 
              size="sm" 
              variant="ghost"
              aria-label="Dismiss policy reminder"
              onClick={() => setIsVisible(false)}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </Alert>
    </div>
  );
}
