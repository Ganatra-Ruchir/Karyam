import client from './client';

export interface BiometricMachine {
  _id?: string;
  name: string;
  ipAddress?: string;
  port?: number;
  serialNumber?: string;
  connectionType: 'sdk' | 'push';
  protocol: 'zk' | 'adms' | 'icms';
  status: 'online' | 'offline';
  lastSync?: string;
  lastPushAt?: string;
  location?: string;
  isActive: boolean;
  notes?: string;
}

/** A push device's token is returned only when it is issued. */
export type CreatedBiometricMachine = BiometricMachine & { pushToken?: string };

const biometricAPI = {
  getMachines: () => client.get('/biometric/machines').then(res => res.data),
  createMachine: (data: Partial<BiometricMachine>): Promise<CreatedBiometricMachine> =>
    client.post('/biometric/machines', data).then(res => res.data),
  /** Issues a new push token; the previous one stops working. */
  rotatePushToken: (id: string): Promise<{ pushToken: string }> =>
    client.post(`/biometric/machines/${id}/push-token`).then(res => res.data),
  updateMachine: (id: string, data: Partial<BiometricMachine>) => client.patch(`/biometric/machines/${id}`, data).then(res => res.data),
  deleteMachine: (id: string) => client.delete(`/biometric/machines/${id}`).then(res => res.data),
  syncMachine: (id: string) => client.post(`/biometric/machines/${id}/sync`).then(res => res.data),
};

export default biometricAPI;
