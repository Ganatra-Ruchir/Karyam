// Unified API exports
import api from './client';

// Export all API modules
export * from './authAPI';
export * from './partnersAPI';
export * from './contactsAPI';
export { contactsAPI } from './contactsAPI';
export * from './projectsAPI';
export * from './tasksAPI';
export * from './teamMembersAPI';
export * from './attendanceAPI';
export * from './leaveAPI';
export * from './reportsAPI';
export * from './analyticsAPI';
export * from './adminAPI';
export * from './settingsAPI';
export * from './teamMemberReportAPI';
export * from './notificationAPI';
export * from './geofenceAPI';



export type { Partner as Customer, PartnerFilterParams as CustomerFilterParams, PartnerStats as CustomerStats } from './partnersAPI';
export { updatePartnerStatus as updateCustomerStatus, deletePartner as deleteCustomer } from './partnersAPI';

export default api;
export { api };