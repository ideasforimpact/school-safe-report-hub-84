
import { FileItem } from './fileTypes';

export type ResourceCategory = 'posters' | 'policy' | 'guidelines' | 'forms' | 'youtube' | 'other';

// Single source of truth for resource categories: both the Upload Resource
// form's category dropdown and the EduSafe Resources page's category filter
// read from this list, so a new category shows up in both places at once.
export const RESOURCE_CATEGORIES: { value: ResourceCategory; label: string }[] = [
  { value: 'posters', label: 'Posters' },
  { value: 'policy', label: 'Policy' },
  { value: 'guidelines', label: 'Guidelines' },
  { value: 'forms', label: 'Forms' },
  { value: 'youtube', label: 'YouTube Link' },
  { value: 'other', label: 'Other' },
];

export interface EduSafeResource {
  id: string;
  title: string;
  description: string;
  category: ResourceCategory;
  tags: string[];
  uploadDate: string;
  uploaderId: string;
  uploaderName: string;
  ownerType: 'school' | 'saas';
  clientId?: string;
  resourceType: 'Organisational Resource' | 'Global Resource';
  document_url: string; // Direct URL to the file in Supabase storage
  youtube_link?: string; // YouTube URL for video resources
  file?: FileItem; // Optional for backward compatibility
}
