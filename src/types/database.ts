export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type OrganizationRole = 'owner' | 'admin' | 'analyst' | 'viewer'
export type DocumentFileType = 'PDF' | 'DOCX' | 'XLSX' | 'SCAN' | 'IMAGE'
export type DocumentProcessingStatus = 'uploading' | 'processing' | 'processed' | 'review_required' | 'failed'
export type JobType = 'ocr' | 'schema_extraction' | 'embedding' | 'redline_compare'
export type JobStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled'
export type AuditEventType = 'upload' | 'extraction' | 'review' | 'workflow' | 'system'

export type ExtractionStatus = 'in_progress' | 'completed' | 'failed'
export type ExtractionMethod = 'pdf_native' | 'docx_xml' | 'xlsx_sheet' | 'gemini_ocr' | 'tiff_ocr'

export interface Database {
  public: {
    Tables: {
      organizations: {
        Row: {
          id: string
          name: string
          slug: string
          tier: string
          settings: Json
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          name: string
          slug: string
          tier?: string
          settings?: Json
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          name?: string
          slug?: string
          tier?: string
          settings?: Json
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      organization_members: {
        Row: {
          id: string
          organization_id: string
          user_id: string
          role: OrganizationRole
          created_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          user_id: string
          role?: OrganizationRole
          created_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          user_id?: string
          role?: OrganizationRole
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'organization_members_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          }
        ]
      }
      collections: {
        Row: {
          id: string
          organization_id: string
          name: string
          description: string | null
          color: string | null
          is_default: boolean
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          name: string
          description?: string | null
          color?: string | null
          is_default?: boolean
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          name?: string
          description?: string | null
          color?: string | null
          is_default?: boolean
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'collections_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          }
        ]
      }
      documents: {
        Row: {
          id: string
          organization_id: string
          name: string
          storage_path: string | null
          file_type: DocumentFileType
          file_size_bytes: number
          pages: number
          status: DocumentProcessingStatus
          confidence_score: number | null
          extracted_entities_count: number
          extracted_metadata: Json
          tags: string[]
          uploaded_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          name: string
          storage_path?: string | null
          file_type: DocumentFileType
          file_size_bytes: number
          pages?: number
          status?: DocumentProcessingStatus
          confidence_score?: number | null
          extracted_entities_count?: number
          extracted_metadata?: Json
          tags?: string[]
          uploaded_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          name?: string
          storage_path?: string | null
          file_type?: DocumentFileType
          file_size_bytes?: number
          pages?: number
          status?: DocumentProcessingStatus
          confidence_score?: number | null
          extracted_entities_count?: number
          extracted_metadata?: Json
          tags?: string[]
          uploaded_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'documents_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          }
        ]
      }
      collection_documents: {
        Row: {
          id: string
          organization_id: string
          collection_id: string
          document_id: string
          created_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          collection_id: string
          document_id: string
          created_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          collection_id?: string
          document_id?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'collection_documents_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'fk_collection_docs_collection'
            columns: ['collection_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'collections'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'fk_collection_docs_document'
            columns: ['document_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'documents'
            referencedColumns: ['id', 'organization_id']
          }
        ]
      }
      processing_jobs: {
        Row: {
          id: string
          organization_id: string
          document_id: string
          job_type: JobType
          status: JobStatus
          progress: number
          error_message: string | null
          started_at: string | null
          completed_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          document_id: string
          job_type: JobType
          status?: JobStatus
          progress?: number
          error_message?: string | null
          started_at?: string | null
          completed_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          document_id?: string
          job_type?: JobType
          status?: JobStatus
          progress?: number
          error_message?: string | null
          started_at?: string | null
          completed_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'processing_jobs_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'processing_jobs_document_id_fkey'
            columns: ['document_id']
            isOneToOne: false
            referencedRelation: 'documents'
            referencedColumns: ['id']
          }
        ]
      }
      audit_events: {
        Row: {
          id: string
          organization_id: string
          user_id: string | null
          actor_name: string
          actor_avatar: string | null
          actor_role: string | null
          event_type: AuditEventType
          action: string
          target: string
          metadata: Json
          created_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          user_id?: string | null
          actor_name: string
          actor_avatar?: string | null
          actor_role?: string | null
          event_type: AuditEventType
          action: string
          target: string
          metadata?: Json
          created_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          user_id?: string | null
          actor_name?: string
          actor_avatar?: string | null
          actor_role?: string | null
          event_type?: AuditEventType
          action?: string
          target?: string
          metadata?: Json
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'audit_events_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          }
        ]
      }
      document_contents: {
        Row: {
          document_id: string
          organization_id: string
          extracted_text: string
          extraction_status: ExtractionStatus
          extraction_method: ExtractionMethod | null
          character_count: number
          error_message: string | null
          processing_token: string | null
          lease_expires_at: string | null
          processed_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          document_id: string
          organization_id: string
          extracted_text?: string
          extraction_status?: ExtractionStatus
          extraction_method?: ExtractionMethod | null
          character_count?: number
          error_message?: string | null
          processing_token?: string | null
          lease_expires_at?: string | null
          processed_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          document_id?: string
          organization_id?: string
          extracted_text?: string
          extraction_status?: ExtractionStatus
          extraction_method?: ExtractionMethod | null
          character_count?: number
          error_message?: string | null
          processing_token?: string | null
          lease_expires_at?: string | null
          processed_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'fk_document_contents_doc_org'
            columns: ['document_id', 'organization_id']
            isOneToOne: true
            referencedRelation: 'documents'
            referencedColumns: ['id', 'organization_id']
          }
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      claim_document_extraction: {
        Args: {
          p_document_id: string
          p_organization_id: string
          p_force?: boolean
          p_lease_seconds?: number
        }
        Returns: Array<{
          claimed: boolean
          processing_token: string | null
          lease_expires_at: string | null
          current_status: string | null
        }>
      }
      complete_document_extraction: {
        Args: {
          p_document_id: string
          p_organization_id: string
          p_processing_token: string
          p_extraction_method: string
          p_extracted_text: string
        }
        Returns: boolean
      }
      fail_document_extraction: {
        Args: {
          p_document_id: string
          p_organization_id: string
          p_processing_token: string
          p_error_message: string
          p_extraction_method?: string | null
        }
        Returns: boolean
      }
      is_org_member: {
        Args: {
          org_id: string
        }
        Returns: boolean
      }
      is_org_admin: {
        Args: {
          org_id: string
        }
        Returns: boolean
      }
      is_org_editor: {
        Args: {
          org_id: string
        }
        Returns: boolean
      }
      is_org_owner: {
        Args: {
          org_id: string
        }
        Returns: boolean
      }
      create_organization_with_owner: {
        Args: {
          org_name: string
          org_slug: string
          org_tier?: string
        }
        Returns: string
      }
      storage_is_valid_path: {
        Args: {
          name: string
        }
        Returns: boolean
      }
      storage_extract_org_id: {
        Args: {
          name: string
        }
        Returns: string | null
      }
      storage_extract_doc_id: {
        Args: {
          name: string
        }
        Returns: string | null
      }
      storage_doc_matches_org: {
        Args: {
          name: string
        }
        Returns: boolean
      }
    }
    Enums: {
      organization_role: OrganizationRole
      document_file_type: DocumentFileType
      document_processing_status: DocumentProcessingStatus
      job_type: JobType
      job_status: JobStatus
      audit_event_type: AuditEventType
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}
