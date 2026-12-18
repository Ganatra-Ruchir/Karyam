import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/lib/api/client';
import { getCurrentPosition } from '@/lib/utils/geolocation';

export const useMyTeamMember = (userId?: string) => {
  return useQuery({
    queryKey: ['myTeamMember', userId],
    queryFn: async () => {
      const { data } = await api.get('/team-members/me');
      return data;
    },
    enabled: !!userId,
    staleTime: 300000,
    gcTime: 600000
  });
};

/**
 * Leave history for the signed-in user.
 *
 * `enabled` no longer waits on a team member id: `/leaves/my-leaves` resolves
 * the caller server-side, and gating on the id meant that when
 * `/team-members/me` failed this query never ran at all — leaving the leave
 * section permanently empty with nothing to retry.
 */

export const useLeaves = (teamMemberId?: string) => {
  return useQuery({
    queryKey: ['leaves', teamMemberId],
    queryFn: async () => {
      const { data } = await api.get('/leaves/my-leaves');
      return data;
    },
    staleTime: 60000,
    gcTime: 300000
  });
};

// Same reasoning as useLeaves: `/attendance/my-attendance` is self-resolving.
export const useAttendance = (teamMemberId?: string) => {
  return useQuery({
    queryKey: ['attendance', teamMemberId],
    queryFn: async () => {
      const { data } = await api.get('/attendance/my-attendance');
      return data;
    },
    staleTime: 60000,
    gcTime: 300000
  });
};

export const useLeaveBalance = (teamMemberId?: string) => {
  return useQuery({
    queryKey: ['leaveBalance', teamMemberId],
    queryFn: async () => {
      const { data } = await api.get(`/leaves/balance/${teamMemberId}`);
      return data;
    },
    enabled: !!teamMemberId
  });
};

export const useTodayAttendance = (teamMemberId?: string) => {
  return useQuery({
    queryKey: ['todayAttendance', teamMemberId],
    queryFn: async () => {
      const { data } = await api.get('/attendance/today');
      return data;
    },
    enabled: true,
    staleTime: 30000,
    gcTime: 60000
  });
};

export const useCheckIn = () => {
  const queryClient = useQueryClient();
  return useMutation({
    // No `teamMember` in the body: the server resolves the caller's own record.
    // Sending a page-held id here is what let one person's check-in occupy
    // another's day, and it is now refused for anyone not entitled to mark
    // attendance for others. A fix is taken here so the record carries one.
    // `extra` carries the reason the server asks for when the day is started
    // outside the agreed hours, so the refused call can be replayed with it.
    mutationFn: async (extra: Record<string, string> = {}) => {
      const { fix } = await getCurrentPosition();
      return api.post('/attendance/checkin', { gpsLocation: fix ?? undefined, ...extra });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['todayAttendance'] });
      queryClient.invalidateQueries({ queryKey: ['attendance'] });
    }
  });
};

export const useAllowedLocations = () => {
  return useQuery({
    queryKey: ['allowedLocations'],
    queryFn: async () => {
      const { data } = await api.get('/attendance/locations');
      return data as Array<{ name: string; latitude: number; longitude: number; radius: number }>;
    },
    staleTime: 300000
  });
};

export const useAttendancePendingApprovals = (enabled = false) => {
  return useQuery({
    queryKey: ['attendancePendingApprovals'],
    queryFn: async () => {
      const { data } = await api.get('/attendance/pending-approvals');
      return data;
    },
    enabled,
    staleTime: 30000,
    retry: false
  });
};

export const useCheckOut = () => {
  const queryClient = useQueryClient();
  return useMutation({
    // As on check-in: an early or late finish is refused until a reason comes
    // with it, and `extra` is how the replayed call carries one.
    mutationFn: async (extra: Record<string, string> = {}) => {
      const { fix } = await getCurrentPosition();
      return api.post('/attendance/checkout', { gpsLocation: fix ?? undefined, ...extra });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['todayAttendance'] });
      queryClient.invalidateQueries({ queryKey: ['attendance'] });
    }
  });
};

export const useCreateLeave = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (formData: FormData) => {
      const payload: any = {};
      formData.forEach((value, key) => { payload[key] = value; });
      // Map 'type' to 'leaveType' as expected by backend
      if (payload.type) { payload.leaveType = payload.type; delete payload.type; }
      return api.post('/leaves', payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leaves'] });
      queryClient.invalidateQueries({ queryKey: ['leaveBalance'] });
    }
  });
};

export const useCancelLeave = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (leaveId: string) => api.patch(`/leaves/${leaveId}/cancel`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leaves'] });
      queryClient.invalidateQueries({ queryKey: ['leaveBalance'] });
    }
  });
};
