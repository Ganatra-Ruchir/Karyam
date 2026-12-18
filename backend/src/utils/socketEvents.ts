import { broadcastToRootOnly } from './socketManager';

// Legacy event emitters. Every function here used to broadcast to all sockets;
// they now deliver to root only (see broadcastToRootOnly). New code uses
// notify() from ./realtime with an explicit audience and an id-only payload.

// Event batching queue
const eventQueue: Map<string, { events: any[], timer: NodeJS.Timeout | null }> = new Map();
const BATCH_DELAY = 100;
const THROTTLE_MAP = new Map<string, number>();
const THROTTLE_INTERVAL = 1000;

const safeEmit = (event: string, data: any) => broadcastToRootOnly(event, data, 'socketEvents');

// Throttled emit - prevents spam
const throttledEmit = (event: string, data: any) => {
  const now = Date.now();
  const lastEmit = THROTTLE_MAP.get(event) || 0;
  
  if (now - lastEmit < THROTTLE_INTERVAL) return;
  
  THROTTLE_MAP.set(event, now);
  safeEmit(event, data);
};

// Batched emit - groups similar events
const batchedEmit = (event: string, data: any) => {
  if (!eventQueue.has(event)) {
    eventQueue.set(event, { events: [], timer: null });
  }
  
  const batch = eventQueue.get(event)!;
  batch.events.push(data);
  
  if (batch.timer) clearTimeout(batch.timer);
  
  batch.timer = setTimeout(() => {
    if (batch.events.length > 0) {
      safeEmit(event, batch.events.length === 1 ? batch.events[0] : batch.events);
      batch.events = [];
    }
    eventQueue.delete(event);
  }, BATCH_DELAY);
};

// Inventory events
export const emitInventoryUpdated = (inventory: any) => batchedEmit('inventory:updated', inventory);
export const emitLowStockAlert = (product: any) => throttledEmit('inventory:low-stock', product);
export const emitInventoryReorderAlert = (product: any) => throttledEmit('inventory:reorder-alert', product);

// Partner events
export const emitNewPartner = (Partner: any) => safeEmit('Partner:new', Partner);
export const emitPartnerUpdated = (Partner: any) => batchedEmit('Partner:updated', Partner);
export const emitLoyaltyPointsUpdated = (data: any) => {
  safeEmit(`Partner:${data.PartnerId}:loyalty-updated`, data);
  safeEmit('loyalty:points-updated', data);
};

// Supplier events
export const emitSupplierUpdated = (supplier: any) => batchedEmit('supplier:updated', supplier);

// Contact events
export const emitContactUpdated = (contact: any) => batchedEmit('contact:updated', contact);

// Product events
export const emitProductUpdated = (product: any) => batchedEmit('product:updated', product);

// Dashboard refresh event
export const emitDashboardRefresh = (data?: any) => throttledEmit('dashboard:refresh', data || {});

// Sales team alert
export const emitSalesTeamAlert = (order: any) => safeEmit('sales:newOrder', order);

// Partner notification
export const emitPartnerNotification = (data: any) => {
  const { PartnerId, notification } = data;
  safeEmit(`Partner:${PartnerId}:notification`, notification);
};

// Product stats updated
export const emitProductStatsUpdated = (data: any) => {
  const { productId, stats } = data;
  batchedEmit(`product:${productId}:statsUpdated`, stats);
};

// Team Member commission update
export const emitTeamMemberCommissionUpdate = (data: any) => {
  const { teamMemberId, commission } = data;
  safeEmit(`teamMember:${teamMemberId}:commissionUpdate`, commission);
};

// Financial events
export const emitInvoiceGenerated = (invoice: any) => safeEmit('finance:invoice-generated', invoice);
export const emitPaymentReconciled = (paymentData: any) => safeEmit('finance:payment-reconciled', paymentData);

// Fulfillment team alerts
export const emitFulfillmentTeamAlert = (data: any) => safeEmit('fulfillment:alert', data);

// Analytics events
export const emitSalesMetricsUpdated = (metrics: any) => throttledEmit('analytics:sales-metrics-updated', metrics);

// Project Finance events
export const emitProjectFinanceUpdated = (projectId: string, data: any) => 
  batchedEmit('project:finance:updated', { projectId, ...data });
export const emitProjectBudgetUpdated = (projectId: string, budget: number) => 
  safeEmit('project:budget:updated', { projectId, budget });
export const emitProjectExpenseCreated = (projectId: string, expense: any) => 
  safeEmit('project:expense:created', { projectId, expense });
export const emitProjectExpenseUpdated = (projectId: string, expense: any) => 
  batchedEmit('project:expense:updated', { projectId, expense });
export const emitProjectExpenseDeleted = (projectId: string, expenseId: string) => 
  safeEmit('project:expense:deleted', { projectId, expenseId });

// Team Member events
export const emitTeamMemberCreated = (teamMember: any) => safeEmit('teamMember:created', teamMember);
export const emitTeamMemberUpdated = (teamMember: any) => batchedEmit('teamMember:updated', teamMember);
export const emitTeamMemberDeleted = (teamMemberId: string) => safeEmit('teamMember:deleted', { _id: teamMemberId });

// Attendance events
export const emitAttendanceCreated = (attendance: any) => safeEmit('attendance:created', attendance);
export const emitAttendanceUpdated = (attendance: any) => batchedEmit('attendance:updated', attendance);

// Leave events
export const emitLeaveCreated = (leave: any) => safeEmit('leave:created', leave);
export const emitLeaveUpdated = (leave: any) => batchedEmit('leave:updated', leave);

// Project events
export const emitProjectCreated = (project: any) => safeEmit('project:created', project);
export const emitProjectUpdated = (project: any) => batchedEmit('project:updated', project);
export const emitProjectDeleted = (projectId: string) => safeEmit('project:deleted', { _id: projectId });

// Task events
export const emitTaskCreated = (task: any) => safeEmit('task:created', task);
export const emitTaskUpdated = (task: any) => batchedEmit('task:updated', task);
export const emitTaskDeleted = (taskId: string) => safeEmit('task:deleted', { _id: taskId });

// Product events
export const emitProductCreated = (product: any) => safeEmit('product:created', product);
export const emitProductDeleted = (productId: string) => safeEmit('product:deleted', { _id: productId });

// Inventory events
export const emitInventoryCreated = (inventory: any) => safeEmit('inventory:created', inventory);
export const emitInventoryDeleted = (inventoryId: string) => safeEmit('inventory:deleted', { _id: inventoryId });

// Partner events
export const emitPartnerCreated = (Partner: any) => safeEmit('Partner:created', Partner);
export const emitPartnerDeleted = (PartnerId: string) => safeEmit('Partner:deleted', { _id: PartnerId });

// Supplier events
export const emitSupplierCreated = (supplier: any) => safeEmit('supplier:created', supplier);
export const emitSupplierDeleted = (supplierId: string) => safeEmit('supplier:deleted', { _id: supplierId });

// Contact events
export const emitContactCreated = (contact: any) => safeEmit('contact:created', contact);
export const emitContactDeleted = (contactId: string) => safeEmit('contact:deleted', { _id: contactId });

// Warehouse events
export const emitWarehouseCreated = (warehouse: any) => safeEmit('warehouse:created', warehouse);
export const emitWarehouseUpdated = (warehouse: any) => batchedEmit('warehouse:updated', warehouse);
export const emitWarehouseDeleted = (warehouseId: string) => safeEmit('warehouse:deleted', { _id: warehouseId });

// User events - never broadcast root user data
export const emitUserCreated = (user: any) => {
  if (user?.role === 'root') return;
  safeEmit('user:created', user);
};
export const emitUserUpdated = (user: any) => {
  if (user?.role === 'root') return;
  batchedEmit('user:updated', user);
};
export const emitUserDeleted = (userId: string) => safeEmit('user:deleted', { _id: userId });
