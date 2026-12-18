"use client";

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import {
  Plus,
  RefreshCw,
  Settings,
  Trash2,
  CheckCircle2,
  XCircle,
  Wifi,
  WifiOff,
  Cloud,
  Database,
  Fingerprint
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import biometricAPI, { BiometricMachine } from '@/lib/api/biometricAPI';
import { toast } from '@/components/ui/use-toast';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { IconButton } from '@/components/ui/icon-button';
import { Spinner } from '@/components/ui/spinner';
import { ErrorState } from '@/components/ui/error-state';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { getErrorMessage } from '@/lib/errorHandler';
import { formatDateTime } from '@/lib/format';

export default function BiometricPage() {
  const router = useRouter();
  const confirm = useConfirm();
  const [machines, setMachines] = useState<BiometricMachine[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [syncing, setSyncing] = useState<string | null>(null);

  useEffect(() => {
    fetchMachines();
  }, []);

  const fetchMachines = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const data = await biometricAPI.getMachines();
      setMachines(data);
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (machine: BiometricMachine) => {
    const deleted = await confirm({
      title: `Delete ${machine.name}?`,
      description: 'The machine stops syncing. Attendance already recorded from it is kept.',
      confirmLabel: 'Delete machine',
      destructive: true,
      onConfirm: () => biometricAPI.deleteMachine(machine._id!),
    });
    if (!deleted) return;
    toast({ title: "Deleted", description: "Machine removed" });
    fetchMachines();
  };

  const handleSync = async (id: string) => {
    try {
      setSyncing(id);
      const result = await biometricAPI.syncMachine(id);
      toast({ 
        title: "Sync Successful", 
        description: `Processed ${result.result.processed} logs. Created ${result.result.created} attendance records.` 
      });
      fetchMachines();
    } catch (error: unknown) {
      toast({
        title: "Sync Failed",
        description: getErrorMessage(error, "Communication error"),
        variant: "destructive"
      });
    } finally {
      setSyncing(null);
    }
  };

  const openAddDialog = () => router.push('/dashboard/biometric/create');
  const openEditDialog = (machine: BiometricMachine) => router.push(`/dashboard/biometric/${machine._id}/edit`);

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Biometric Integration"
          description="Manage attendance machines and synchronization protocols."
          icon={Fingerprint}
          actions={
            <Button onClick={openAddDialog} className="shadow-lg hover:shadow-xl transition-all">
              <Plus className="mr-2 h-4 w-4" /> Add Machine
            </Button>
          }
        />

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card className="border-l-4 border-l-blue-500 shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total Machines</CardTitle>
              <Settings className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{machines.length}</div>
              <p className="text-xs text-muted-foreground">Active endpoints configured</p>
            </CardContent>
          </Card>
          <Card className="border-l-4 border-l-green-500 shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Online Status</CardTitle>
              <Wifi className="h-4 w-4 text-green-500" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{machines.filter(m => m.status === 'online').length}</div>
              <p className="text-xs text-muted-foreground">Devices currently reachable</p>
            </CardContent>
          </Card>
          <Card className="border-l-4 border-l-purple-500 shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Push Endpoints</CardTitle>
              <Cloud className="h-4 w-4 text-purple-500" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{machines.filter(m => m.connectionType === 'push').length}</div>
              <p className="text-xs text-muted-foreground">Cloud-ready machines (ADMS)</p>
            </CardContent>
          </Card>
        </div>

        <Card className="shadow-md">
          <CardHeader>
            <CardTitle>Registered Devices</CardTitle>
            <CardDescription>
              Configured biometric terminals using SDK (Pull) or Push protocols.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Spinner center size="lg" label="Loading machines" />
            ) : loadError ? (
              <ErrorState error={loadError} fallback="Failed to fetch machines" onRetry={fetchMachines} />
            ) : machines.length === 0 ? (
              <div className="text-center py-12 border-2 border-dashed rounded-lg">
                <WifiOff className="mx-auto h-12 w-12 text-muted-foreground opacity-20" />
                <h3 className="mt-4 text-lg font-semibold">No machines found</h3>
                <p className="text-muted-foreground">Add your first biometric terminal to start syncing attendance.</p>
                <Button variant="outline" className="mt-4" onClick={openAddDialog}>Add Machine</Button>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted">
                    <TableHead>Machine Name</TableHead>
                    <TableHead>Connection</TableHead>
                    <TableHead>Address/SN</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Last Sync</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {machines.map((machine) => (
                    <TableRow key={machine._id} className="hover:bg-muted transition-colors">
                      <TableCell className="font-medium">
                        <div className="flex flex-col">
                          <span>{machine.name}</span>
                          <span className="text-xs text-muted-foreground">{machine.location || 'No location'}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={machine.connectionType === 'sdk' ? 'outline' : 'secondary'} className="gap-1">
                          {machine.connectionType === 'sdk' ? <Database className="h-3 w-3" /> : <Cloud className="h-3 w-3" />}
                          {machine.connectionType.toUpperCase()} ({machine.protocol.toUpperCase()})
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {machine.connectionType === 'sdk' ? `${machine.ipAddress}:${machine.port}` : machine.serialNumber}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {machine.status === 'online' ? (
                            <Badge className="bg-success-subtle text-success hover:bg-success-subtle border-success">
                              <CheckCircle2 className="mr-1 h-3 w-3" /> Online
                            </Badge>
                          ) : (
                            <Badge variant="destructive" className="bg-error-subtle text-error hover:bg-error-subtle border-error">
                              <XCircle className="mr-1 h-3 w-3" /> Offline
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-sm">
                        {machine.lastSync ? formatDateTime(machine.lastSync) : 'Never'}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          {machine.connectionType === 'sdk' && (
                            <IconButton
                              label={`Sync ${machine.name} now`}
                              icon={<RefreshCw className={`h-4 w-4 ${syncing === machine._id ? 'animate-spin' : ''}`} />}
                              onClick={() => handleSync(machine._id!)}
                              disabled={syncing === machine._id}
                            />
                          )}
                          <IconButton
                            label={`Edit ${machine.name}`}
                            icon={<Settings className="h-4 w-4 text-blue-600" />}
                            onClick={() => openEditDialog(machine)}
                          />
                          <IconButton
                            label={`Delete ${machine.name}`}
                            icon={<Trash2 className="h-4 w-4 text-red-500" />}
                            onClick={() => handleDelete(machine)}
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

      </div>
    </PageShell>
  );
}
