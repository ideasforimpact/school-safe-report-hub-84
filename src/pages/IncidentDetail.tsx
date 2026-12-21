import Layout from '@/components/layout/Layout';
import IncidentDetailContent from '@/components/incident/IncidentDetailContent';
import IncidentHeader from '@/components/incident/IncidentHeader';
import IncidentClosureForm from '@/components/incident/IncidentClosureForm';
import IncidentTicketRail from '@/components/incident/IncidentTicketRail';
import { cn } from '@/lib/utils';
import { useIncidentDetailPage } from '@/hooks/useIncidentDetailPage';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { AlertTriangle, ArrowLeft } from 'lucide-react';
import { useParams, useNavigate } from 'react-router-dom';
import { useIncidentDetail } from '@/hooks/useIncidentDetail';
import { useIncidents } from '@/contexts/incident';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useIncidentDetail as useIncidentDetailHook } from '@/hooks/incident/useIncidentDetail';
import { FileItem, IncidentStatus } from '@/types/incident';
import { useRealTimeSubHook } from '@/hooks/useRealTimeSubHook';
import { formatDate } from '@/lib/Dateformat';
import Loader from '@/components/common/Loader';
import { useIsReadOnlySwitchedContext } from '@/hooks/useIsReadOnlySwitchedContext';
import { useEmployeeStore } from '@/store/EmployeeContext';
import { supabase } from '@/integrations/supabase/client';

const IncidentDetail = () => {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { incidents, getIncident } = useIncidents();
  const { state } = useEmployeeStore();
  const isReadOnlySwitchedContext = useIsReadOnlySwitchedContext();
  const currentClientContextId = state.activeClientId || state.clientId || null;
  const previousClientContextRef = useRef<string | null>(currentClientContextId);
  
  // Use the incident detail hook to fetch fresh data
  const { incident: fetchedIncident, contributingFactors: fetchedContributingFactors, isLoading: isFetchingIncident, reload } = useIncidentDetailHook(id);
  
  const [incident, setIncident] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isClosureFormOpen, setIsClosureFormOpen] = useState(false);
  const [closureAttachments, setClosureAttachments] = useState<FileItem[]>([]);
  // Prevents realtime events from triggering a duplicate reload within 3 seconds of a recent fetch
  const lastReloadAtRef = useRef<number>(Date.now());

  useEffect(() => {
    const previousClientContextId = previousClientContextRef.current;
    if (
      previousClientContextId &&
      currentClientContextId &&
      previousClientContextId !== currentClientContextId
    ) {
      navigate('/incidents', { replace: true });
      return;
    }
    previousClientContextRef.current = currentClientContextId;
  }, [currentClientContextId, navigate]);

  // Priority: Use fetched incident data if available, otherwise fall back to context
  useEffect(() => {
    console.log("IncidentDetail - Looking for incident with ID:", id);
    console.log("IncidentDetail - Fetched incident:", fetchedIncident);
    console.log("IncidentDetail - Available incidents in context:", Array.isArray(incidents) ? incidents.length : 0);
    
    if (isFetchingIncident) {
      setIsLoading(true);
      return;
    }
    
    if (fetchedIncident) {
      // Convert fetched incident to the format expected by the component
      const convertedIncident = {
        id: fetchedIncident.id,
        ticketId: fetchedIncident.ticket_id,
        type: fetchedIncident.type?.name || 'Unknown',
        category: fetchedIncident.category?.name || 'Unknown',
        subcategory: fetchedIncident.subcategory?.name || '',
        description: fetchedIncident.description,
        date: new Date(fetchedIncident.date),
        location: fetchedIncident.location?.name || 'Unknown',
        peopleInvolved: Array.isArray(fetchedIncident.people_involved) ? fetchedIncident.people_involved : [],
        status: fetchedIncident.status?.name || 'Unknown',
        reportedBy: {
          id: fetchedIncident.created_by?.id || '',
          name: fetchedIncident.created_by
            ? `${fetchedIncident.created_by.first_name} ${fetchedIncident.created_by.last_name}`
            : 'Unknown'
        },
        owner: fetchedIncident.assigned_to ? {
          id: fetchedIncident.assigned_to.id,
          name: `${fetchedIncident.assigned_to.first_name} ${fetchedIncident.assigned_to.last_name}`
        } : undefined,
        facility: fetchedIncident.facility?.name || '',
        documents: Array.isArray(fetchedIncident.documents) ? fetchedIncident.documents : [],
        createdAt: new Date(fetchedIncident.date),
        updatedAt: new Date(fetchedIncident.date),
        priority: fetchedIncident.priority?.name || 'Medium',
        comments: Array.isArray(fetchedIncident.comments) ? fetchedIncident.comments : [],
        reopen: fetchedIncident.reopen || 0,
        // Map closure fields to expected UI field names
        rootCause: fetchedIncident.root_cause_analysis || '',
        learningPoints: fetchedIncident.learning_points || '',
        actions: fetchedIncident.action_taken ? [{
          description: fetchedIncident.action_taken,
          responsiblePerson: '',
          date: new Date(fetchedIncident.date)
        }] : [],
        contributingFactors: Array.isArray(fetchedIncident.contributing_factor) ? fetchedIncident.contributing_factor : [],
        // Keep original fields for closure form pre-population
        rootCauseAnalysis: fetchedIncident.root_cause_analysis || '',
        actionTaken: fetchedIncident.action_taken || '',
        contributingFactor: Array.isArray(fetchedIncident.contributing_factor) ? fetchedIncident.contributing_factor : [],
        // Include recommended_action in both formats for compatibility
        recommended_action: fetchedIncident.recommended_action,
        recommendedAction: fetchedIncident.recommended_action
      };
      console.log("IncidentDetail - Using fetched incident data:", convertedIncident);
      setIncident(convertedIncident);

      // Pre-compute closure attachment URLs from already-loaded data (no extra network call)
      const rawAttachments: Array<Record<string, unknown>> = Array.isArray(fetchedIncident.closure_attachments)
        ? fetchedIncident.closure_attachments
        : [];
      const precomputedAttachments: FileItem[] = rawAttachments
        .filter((a): a is Record<string, unknown> & { id: string; path: string } =>
          !!a && typeof a.id === 'string' && typeof a.path === 'string')
        .map((a) => {
          const { data: { publicUrl } } = supabase.storage
            .from('incident-closure-attachments')
            .getPublicUrl(a.path);
          return {
            id: a.id,
            name: typeof a.name === 'string' ? a.name : '',
            type: typeof a.type === 'string' ? a.type : 'application/octet-stream',
            size: typeof a.size === 'number' ? a.size : 0,
            base64: publicUrl,
            url: publicUrl,
            path: a.path,
          };
        });
      setClosureAttachments(precomputedAttachments);

      setIsLoading(false);
    } else if (id && Array.isArray(incidents) && incidents.length > 0) {
      // Fall back to context data if fetch failed
      const contextIncident = getIncident(id);
      console.log("IncidentDetail - Using context incident:", contextIncident);
      setIncident(contextIncident || null);
      setIsLoading(false);
    } else if (!isFetchingIncident) {
      // No incident found and not loading
      setIncident(null);
      setIsLoading(false);
    }
  }, [id, fetchedIncident, isFetchingIncident, incidents, getIncident]);

  const incidentDetailProps = useIncidentDetailPage(id);
  const { useStatusUpdate, formatDateTime, getStatusColor, getCommentStatusColor } = useIncidentDetail();

  
  // Initialize status update state
  const { statusUpdate, setStatusUpdate } = useStatusUpdate(
    incident?.status || 'Open'
  );
  
  // Refresh function to reload incident data without full page refresh
  const handleRefreshIncident = useCallback(async () => {
    lastReloadAtRef.current = Date.now();
    try {
      if (reload) {
        await reload();
      }
    } catch (error) {
      console.error('Error refreshing incident:', error);
    }
  }, [reload]);

  // Realtime-triggered refresh: skip if a fetch completed within the last 3 seconds
  const handleRealtimeRefresh = useCallback(() => {
    if (Date.now() - lastReloadAtRef.current < 3000) return;
    handleRefreshIncident();
  }, [handleRefreshIncident]);

  // Handle close button click - open the closure form
  const handleCloseButtonClick = async () => {
    if (isReadOnlySwitchedContext) return;
    setIsClosureFormOpen(true);
  };

  // Handle closure form submission
  const handleClosureFormSubmit = () => {
    setIsClosureFormOpen(false);
    handleRefreshIncident();
  };

  // Create a wrapper function for status change that matches the expected signature
  const handleStatusChangeWrapper = useCallback(async () => {
    try {
      await incidentDetailProps.handleStatusChange(statusUpdate);
      console.log('real time update',statusUpdate,id);
      
      handleRefreshIncident();
    } catch (error) {
      console.error('Error updating status:', error);
    }
  }, [incidentDetailProps, statusUpdate, handleRefreshIncident, id]);
  
  useRealTimeSubHook({
    channelName: `incident-comments-${id}`,
    events: '*',
    table: 'incidents',
    enabled: !!id,
    onPayload: handleRealtimeRefresh,
  });
 
  // Feature flag: VITE_INCIDENT_TICKET_RAIL_ENABLED === 'true' shows the new
  // ticket rail layout; anything else (unset, 'false') falls back to the
  // pre-existing single-column layout with no rail.
  const showTicketRail = import.meta.env.VITE_INCIDENT_TICKET_RAIL_ENABLED === 'true';
  const detailWrapperClass = showTicketRail ? 'w-full' : 'w-full px-4 sm:px-6 lg:px-8';

  // Keep the ticket rail mounted while only the detail content changes.
  // This preserves its loaded state across ticket navigation and avoids unnecessary refetches.
  const renderDetailColumn = () => {
    if (isLoading || isFetchingIncident) {
      return (
        <div className="flex items-center justify-center min-h-[calc(100vh-5rem)]">
          <Loader text="Loading incident details..." />
        </div>
      );
    }

    if (!incident) {
      return (
        <div className={cn(detailWrapperClass, 'py-6')}>
          <Alert variant="destructive" className="mb-4">
            <AlertTriangle className="h-5 w-5" />
            <AlertTitle className="ml-2">Incident not found</AlertTitle>
            <AlertDescription className="ml-2">
              The incident you're looking for doesn't exist or has been removed.
            </AlertDescription>
          </Alert>

          <div className="flex justify-center mt-6">
            <Button
              className="mr-4 flex items-center"
              onClick={() => navigate('/incidents')}
            >
              <ArrowLeft className="h-4 w-4 mr-2" />
              Return to Incidents List
            </Button>
            {!isReadOnlySwitchedContext && (
              <Button
                variant="outline"
                onClick={() => navigate('/report-incident')}
              >
                Report New Incident
              </Button>
            )}
          </div>
        </div>
      );
    }

    // Create props for IncidentDetailContent with all required fields including working comment functionality
    const contentProps = {
      incident,
      statusUpdate,
      setStatusUpdate: (status: string) => setStatusUpdate(status as IncidentStatus),
      incidentActivities: Array.isArray(incidentDetailProps.incidentActivities) ? incidentDetailProps.incidentActivities : [],
      commentText: '',
      setCommentText: () => {},
      commentFiles: [],
      setCommentFiles: () => {},
      isSubmitting: false,
      handleCommentSubmit: handleRefreshIncident,
      handleActionSubmit: () => Promise.resolve(),
      handleStatusChange: incidentDetailProps.handleStatusChange,
      formatDate: formatDate,
      formatDateTime: formatDateTime,
      getStatusColor: getStatusColor,
      getCommentStatusColor: getCommentStatusColor,
      addComment: () => Promise.resolve(),
      updateComment: () => Promise.resolve(),
      deleteComment: () => Promise.resolve(),
      canEditComment: () => false,
      user: { id: '', name: '' },
      isAdmin: false,
      updateIncident: () => Promise.resolve(),
      navigate,
      onRefreshIncident: handleRefreshIncident,
      isReadOnly: isReadOnlySwitchedContext
    };

    return (
      <>
        {/* Back button — rendered here for the old (no-rail) layout only; the
            rail layout renders it once, above the rail + detail column. */}
        {!showTicketRail && (
          <div className={cn(detailWrapperClass, 'pb-0')}>
            <Button
              variant="ghost"
              className="flex items-center -ml-4 mb-4"
              onClick={() => navigate('/incidents')}
            >
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Incidents
            </Button>
          </div>
        )}

        {/* Single IncidentHeader component with Close, Reopen and Edit buttons */}
        <div className={cn(detailWrapperClass, 'pb-6')}>
          <IncidentHeader
            incident={incident}
            statusUpdate={statusUpdate}
            setStatusUpdate={setStatusUpdate}
            onStatusChange={handleStatusChangeWrapper}
            getStatusColor={getStatusColor}
            onCloseButtonClick={handleCloseButtonClick}
            onIncidentUpdate={handleRefreshIncident}
            isReadOnly={isReadOnlySwitchedContext}
          />
        </div>

        <IncidentDetailContent {...contentProps} />

        {/* Incident Closure Form */}
        <IncidentClosureForm
          incident={incident}
          isOpen={isClosureFormOpen && !incident?.isVoided && !isReadOnlySwitchedContext}
          onClose={() => setIsClosureFormOpen(false)}
          onSubmit={handleClosureFormSubmit}
          factorOptions={fetchedContributingFactors}
          preloadedClosureAttachments={closureAttachments}
        />
      </>
    );
  };

  if (!showTicketRail) {
    return (
      <Layout>
        <div className="p-6 w-full">{renderDetailColumn()}</div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="w-full p-6">
        {/* Kept (hidden) while loading to reserve its space — mounting it after
            load shifted the ticket rail down. Omitted when not found, as before. */}
        {(incident || isLoading || isFetchingIncident) && (
          <div className="w-full pb-4">
            <Button
              variant="ghost"
              className={cn('flex items-center -ml-4', (isLoading || isFetchingIncident) && 'invisible')}
              onClick={() => navigate('/incidents')}
            >
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Incidents
            </Button>
          </div>
        )}

        <div className="flex gap-8 items-start">
          <IncidentTicketRail selectedIncidentId={id} />

          <div className="flex-1 min-w-0">
            {renderDetailColumn()}
          </div>
        </div>
      </div>
    </Layout>
  );
};

export default IncidentDetail;
