import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { toast } from 'sonner';
import { UploadCloud } from 'lucide-react';
import Layout from '@/components/layout/Layout';
import { runImportConfiguration } from '@/services/backoffice/importConfigurationService';
import FileUploadValidator from '@/components/common/FileUploadValidator';

interface ClientType { id: string; key: string; name: string }
interface ClientRow { id: string; name: string; client_type: ClientType | null }
interface ImportLogSection { inserted_ids: string[]; already_existing_ids: string[]; errors: string[] }
interface ImportLog {
  id: string;
  client_id: string;
  response_status: string;
  response_code: number;
  created_at: string;
  log: Record<string, ImportLogSection> | null;
}

// Mirrors the section keys written into `tableLogs` by
// supabase/functions/import-configuration/index.ts.
const SECTION_LABELS: Record<string, string> = {
  categories: 'Categories',
  sub_categories: 'Sub-Categories',
  contributing_factors: 'Contributing Factors',
  report_types: 'Report Types',
  priorities: 'Priorities',
  custom_forms: 'Custom Forms',
  assessment_templates: 'Assessment Templates',
  backoffice_edusafe_resource: 'Edu Resources',
};

const flattenLogErrors = (log: ImportLog['log']): string[] => {
  if (!log) return [];
  const flattened: string[] = [];
  for (const [key, label] of Object.entries(SECTION_LABELS)) {
    const sectionErrors = log[key]?.errors;
    if (sectionErrors && sectionErrors.length > 0) {
      for (const message of sectionErrors) {
        flattened.push(`${label}: ${message}`);
      }
    }
  }
  return flattened;
};

const BackofficeImportConfiguration = () => {
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [logs, setLogs] = useState<ImportLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [viewingErrorsForClientId, setViewingErrorsForClientId] = useState<string | null>(null);

  const processedClientIds = useMemo(() => new Set(logs.map(l => l.client_id)), [logs]);

  const viewingErrorsClient = useMemo(() => {
    if (!viewingErrorsForClientId) return null;
    const client = clients.find(c => c.id === viewingErrorsForClientId);
    const log = logs.find(l => l.client_id === viewingErrorsForClientId);
    return client ? { name: client.name, errors: flattenLogErrors(log?.log ?? null) } : null;
  }, [viewingErrorsForClientId, clients, logs]);

  const fetchClientsAndLogs = async () => {
    const [{ data: clientData }, { data: logData }] = await Promise.all([
      supabase.from('clients').select('id,name,client_type:client_type_id(id,key,name)').order('name'),
      supabase.from('configuration_import_logs').select('id,client_id,response_status,response_code,created_at,log').order('created_at', { ascending: false }),
    ]);
    setClients((clientData as unknown as ClientRow[]) || []);
    setLogs((logData as unknown as ImportLog[]) || []);
  };

  useEffect(() => { fetchClientsAndLogs(); }, []);

  const triggerImport = async (clientId: string) => {
    setLoading(true);
    try {
      const { data, error } = await runImportConfiguration(clientId);
      if (error) throw error;
      if (data?.status === 'failed') {
        toast.error('Import completed with errors');
      } else {
        toast.success('Import completed — all 3 client types imported');
      }
      await fetchClientsAndLogs();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to import');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Layout>
      <div className="space-y-8 p-[50px]">
        <Card>
          <CardHeader>
            <CardTitle>Client Import Status</CardTitle>
            <CardDescription>
              Triggers a one-time import of all configuration data (school, work &amp; institute types) for a client.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-gray-600">
                    <th className="py-2">Client</th>
                    <th className="py-2">Type</th>
                    <th className="py-2">Status</th>
                    <th className="py-2">Code</th>
                    <th className="py-2">Timestamp</th>
                    <th className="py-2 text-center">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {clients.map(client => {
                    const log = logs.find(l => l.client_id === client.id);
                    const isNewClient = !processedClientIds.has(client.id);
                    const errors = flattenLogErrors(log?.log ?? null);

                    return (
                      <tr key={client.id} className="border-t">
                        <td className="py-2">{client.name}</td>
                        <td className="py-2">
                          <span className="inline-block capitalize rounded-full px-2 py-0.5 text-xs font-medium bg-muted text-muted-foreground">
                            {client.client_type?.name || '—'}
                          </span>
                        </td>
                        <td className="py-2">
                          <div className="flex items-center gap-2">
                            <span className="capitalize">{log?.response_status || 'Pending'}</span>
                            {errors.length > 0 && (
                              <TooltipProvider>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Badge
                                      variant="destructive"
                                      className="cursor-pointer"
                                      onClick={() => setViewingErrorsForClientId(client.id)}
                                    >
                                      {errors.length} error{errors.length !== 1 ? 's' : ''}
                                    </Badge>
                                  </TooltipTrigger>
                                  <TooltipContent side="right" align="center" className="max-w-xs whitespace-normal">
                                    <ul className="text-xs space-y-1 text-left">
                                      {errors.slice(0, 5).map((message, index) => (
                                        <li key={index}>{message}</li>
                                      ))}
                                      {errors.length > 5 && <li>...and {errors.length - 5} more</li>}
                                    </ul>
                                  </TooltipContent>
                                </Tooltip>
                              </TooltipProvider>
                            )}
                          </div>
                        </td>
                        <td className="py-2">
                          {log?.response_code ?? '-'}
                        </td>
                        <td className="py-2">
                          {log ? new Date(log.created_at).toLocaleString() : '-'}
                        </td>
                        <td className="py-2 text-center">
                          {isNewClient && (
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Trigger Import (all 3 types)"
                              onClick={() => triggerImport(client.id)}
                              disabled={loading}
                              className="text-primary hover:text-primary/80"
                            >
                              <UploadCloud className="h-5 w-5" />
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>

      <Dialog open={!!viewingErrorsForClientId} onOpenChange={(open) => !open && setViewingErrorsForClientId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Import Errors — {viewingErrorsClient?.name}</DialogTitle>
          </DialogHeader>
          <FileUploadValidator errors={viewingErrorsClient?.errors ?? []} errorTitle="Import Errors" />
        </DialogContent>
      </Dialog>
    </Layout>
  );
};

export default BackofficeImportConfiguration;
