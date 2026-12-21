import React, { useState, useEffect, useRef } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Upload, Loader2 } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useEmployeeVerification } from '@/contexts/employee-verification';
import { useAuth } from '@/contexts/AuthContext';
import { useEmployeeStore } from '@/store/EmployeeContext';
import { getEmployeeData } from '@/store/employeeSelectors';
import { supabase } from '@/integrations/supabase/client';
import { FileItem } from '@/types/fileTypes';
import DocumentForm from './form/DocumentForm';
import DocumentTypeSelector from './DocumentTypeSelector';

interface AddDocumentFormProps {
  employeeId: string;
  onSuccess?: () => void;
}

const AddDocumentForm: React.FC<AddDocumentFormProps> = ({ employeeId, onSuccess }) => {
  const [selectedTypeId, setSelectedTypeId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [files, setFiles] = useState<FileItem[]>([]);
  const { toast } = useToast();
  const { user } = useAuth();
  const { state } = useEmployeeStore();
  const employeeData = getEmployeeData(state);
  const { 
    addDocument, 
    fetchEmployeeDocuments, 
    documentTypes, 
    fetchDocumentStatuses, 
    documentStatuses,
    getEmployeeDocuments
  } = useEmployeeVerification();

  const docStatusFetchedRef = useRef(false);
  const docsFetchedRef = useRef(false);

  // Fetch reference data once — guarded by ref so remounts don't duplicate the call
  useEffect(() => {
    if (docStatusFetchedRef.current) return;
    docStatusFetchedRef.current = true;
    fetchDocumentStatuses();
  }, [fetchDocumentStatuses]);

  // Fetch employee documents once per employeeId — guarded by ref
  useEffect(() => {
    if (!employeeId || docsFetchedRef.current) return;
    docsFetchedRef.current = true;
    fetchEmployeeDocuments(employeeId);
  }, [employeeId, fetchEmployeeDocuments]);

  const handleFileUploaded = (base64: string) => {
    // This function will be called when a file is uploaded
    console.log('File uploaded, size:', base64.length);
  };

  const getDocumentTypeLabel = (typeId: string): string => {
    const docType = documentTypes.find(type => type.id === typeId);
    return docType?.description || docType?.name || 'Document';
  };

  // Check if selected type is driving license
  const isDrivingLicense = (typeId: string): boolean => {
    const docType = documentTypes.find(type => type.id === typeId);
    return docType?.name === 'driving_license' || typeId === '4';
  };

  // Check if selected type is passport
  const isPassport = (typeId: string): boolean => {
    const docType = documentTypes.find(type => type.id === typeId);
    return docType?.name === 'passport' || typeId === '5';
  };

  // #974: Aadhaar, PAN, Passport and Voter ID are captured as number only (no file upload).
  // Driving Licence is intentionally excluded and still needs a file.
  const isNumberOnlyGovId = (typeId: string): boolean => {
    const docType = documentTypes.find(type => type.id === typeId);
    return ['aadhar', 'pan', 'passport', 'voter_id'].includes(docType?.name || '');
  };

  // Check if selected type is bank account
  const isBankAccount = (typeId: string): boolean => {
    const docType = documentTypes.find(type => type.id === typeId);
    return docType?.name === 'bank_account' || typeId === '3';
  };

  // Check if selected type is other documents


  // Get existing document for the selected type
  const getExistingDocument = (typeId: string) => {
    const existingDocuments = getEmployeeDocuments(employeeId);
    return existingDocuments.find(doc => doc.documentTypeId === typeId);
  };

  const handleSubmit = async (values: {
    otherType?: string;
    documentImage?: string;
    documentNumber?: string;
    dateOfBirth?: string;
    accountNumber?: string;
    ifscCode?: string;
  }) => {
    if (!selectedTypeId) {
      toast({
        title: 'Error',
        description: 'Please select a document type',
        variant: 'destructive',
      });
      return;
    }

    

    // Special handling for Bank Statement Analysis
    if (values.otherType === 'bank_statement_analysis') {
      if (!values.documentImage) {
        toast({
          title: 'Error',
          description: 'Please upload a PDF bank statement',
          variant: 'destructive',
        });
        return;
      }

      const clientId = employeeData?.clientId || state.clientId;
      if (!clientId) {
        toast({
          title: 'Error',
          description: 'Client ID not found. Please ensure you are logged in properly.',
          variant: 'destructive',
        });
        return;
      }

      setIsSubmitting(true);
      try {
        console.log('Calling other-document-verification edge function for Bank Statement Analysis');
        
        const { data, error } = await supabase.functions.invoke('other-document-verification', {
          body: {
            action: 'processBankStatementAnalysis',
            employeeId,
            clientId,
            documentImage: values.documentImage,
            documentTypeId: selectedTypeId,
            params: { selected: 'bank_statement_analysis' }
          }
        });

        if (error) {
          console.error('Error calling other-document-verification function:', error);
          throw error;
        }

        console.log('Bank Statement Analysis upload response:', data);

        if (data?.success) {
          toast({
            title: 'Bank Statement Submitted',
            description: 'The bank statement has been uploaded successfully and is being processed.',
          });
          
          // Refresh employee documents to show the new document
          if (employeeId) {
            fetchEmployeeDocuments(employeeId);
          }
          
          // Reset form
          setSelectedTypeId(null);
          setFiles([]);
          if (onSuccess) onSuccess();
        } else {
          throw new Error(data?.error || 'Failed to upload bank statement');
        }
      } catch (error) {
        console.error('Error submitting bank statement:', error);
        toast({
          title: 'Error',
          description: 'Failed to submit bank statement. Please try again.',
          variant: 'destructive',
        });
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    // For non-bank accounts, validate document image
    // #974: not required for number-only gov IDs (Aadhaar, PAN, Passport, Voter ID)
    if (!isBankAccount(selectedTypeId) && !isNumberOnlyGovId(selectedTypeId) && !values.documentImage) {
      toast({
        title: 'Error',
        description: 'Please upload a document image',
        variant: 'destructive',
      });
      return;
    }

    // For driving license and passport, validate date of birth
    if ((isDrivingLicense(selectedTypeId) || isPassport(selectedTypeId)) && !values.dateOfBirth) {
      toast({
        title: 'Error',
        description: 'Please provide date of birth for this document',
        variant: 'destructive',
      });
      return;
    }

    // For bank account, validate account number and IFSC code
    if (isBankAccount(selectedTypeId) && (!values.accountNumber || !values.ifscCode)) {
      toast({
        title: 'Error',
        description: 'Please provide account number and IFSC code for bank account',
        variant: 'destructive',
      });
      return;
    }

    setIsSubmitting(true);
    try {
      // Find the pending status ID
      const pendingStatus = documentStatuses.find(status => status.name.toLowerCase() === 'pending');

      // Prepare params object based on document type
      let params;
      if ((isDrivingLicense(selectedTypeId) || isPassport(selectedTypeId)) && values.dateOfBirth) {
        params = { DOB: values.dateOfBirth };
      } else if (isBankAccount(selectedTypeId)) {
        params = { 
          accountNumber: values.accountNumber,
          ifscCode: values.ifscCode,
          'ifsc-details': true
        };
      } else if (documentTypes.find(type => type.id === selectedTypeId)?.name === 'manual' && values.otherType) {
        params = { otherType: values.otherType };
      }

      const documentData = {
        employeeId,
        documentTypeId: selectedTypeId,
        documentNumber: values.documentNumber,
        documentImage: isBankAccount(selectedTypeId)
          ? 'not-required-for-bank-account'
          // #974: number-only gov IDs are sent without a file
          : (isNumberOnlyGovId(selectedTypeId) ? '' : values.documentImage),
        documentStatusId: pendingStatus?.id,
        verificationStatus: 'pending' as 'pending' | 'verified' | 'failed',
        params: params // Add params object with DOB for driving license or account details for bank
      };

      console.log('Adding document with data:', {
        employeeId: documentData.employeeId,
        documentTypeId: documentData.documentTypeId,
        documentNumber: documentData.documentNumber ? 'Provided' : 'Not provided',
        documentStatusId: documentData.documentStatusId || 'Not provided',
        verificationStatus: documentData.verificationStatus,
        params: params ? JSON.stringify(params) : 'Not provided',
        // Don't log entire base64 string
        documentImageSize: isBankAccount(selectedTypeId) ? 'Not required for bank account' : (documentData.documentImage ? documentData.documentImage.length : 0),
      });

      await addDocument(documentData);
      
      toast({
        title: 'Document Added',
        description: `The ${getDocumentTypeLabel(selectedTypeId)} has been ${isBankAccount(selectedTypeId) ? 'submitted' : 'uploaded'} successfully and is pending verification.`,
      });
      
      // Reset form
      setSelectedTypeId(null);
      setFiles([]);
      if (onSuccess) onSuccess();
    } catch (error) {
      console.error('Error adding document:', error);
      toast({
        title: 'Error',
        description: 'Failed to add document. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Card className="border border-blue-100 bg-gradient-to-br from-white to-blue-50">
      <CardContent className="pt-6">
        <div className="flex items-center mb-4">
          <Upload className="h-5 w-5 mr-2 text-primary" />
          <h3 className="text-lg font-medium">Upload Document for Verification</h3>
        </div>
        
        <div className="space-y-6 w-full">
          <div>
            <h4 className="text-sm font-medium mb-3">Select Document Type <span className="text-red-500">*</span></h4>
            <div className="w-full">
              <DocumentTypeSelector 
                selectedTypeId={selectedTypeId} 
                onChange={(typeId) => {
                  setSelectedTypeId(typeId);
                  // Show notification if document already exists
                  const existingDoc = getExistingDocument(typeId);
                  if (existingDoc) {
                    const docType = documentTypes.find(type => type.id === typeId);
                    toast({
                      title: "Document Already Exists",
                      description: `A ${docType?.description || 'document'} is already uploaded. You can update it by uploading a new one.`,
                    });
                  }
                }}
                employeeId={employeeId}
              />
            </div>
            {!selectedTypeId && <p className="text-xs text-red-500 mt-2">Please select a document type</p>}
          </div>

          {selectedTypeId && (
            <DocumentForm
              employeeId={employeeId}
              selectedTypeId={selectedTypeId}
              files={files}
              isSubmitting={isSubmitting}
              onSubmit={handleSubmit}
              onCancel={() => {
                setSelectedTypeId(null);
                setFiles([]);
              }}
              onFileUploaded={handleFileUploaded}
            />
          )}

          {isSubmitting && (
            <div className="flex justify-center items-center py-4">
              <Loader2 className="h-8 w-8 text-primary animate-spin" />
              <p className="ml-2 text-gray-600">{isBankAccount(selectedTypeId || '') ? 'Submitting details...' : 'Uploading document...'}</p>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
};

export default AddDocumentForm;
