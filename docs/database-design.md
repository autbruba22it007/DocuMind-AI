# DocuMind AI — Database Architecture & Supabase Integration Proposal

## 1. Overview
DocuMind AI is architected as a secure multi-tenant enterprise document intelligence platform. This document defines the schema, security model, and data access boundary for incremental integration with Supabase and PostgreSQL.

---

## 2. Entity Relationship Model

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERS : has
    ORGANIZATIONS ||--o{ COLLECTIONS : owns
    ORGANIZATIONS ||--o{ DOCUMENTS : stores
    ORGANIZATIONS ||--o{ PROCESSING_JOBS : executes
    ORGANIZATIONS ||--o{ AUDIT_EVENTS : records

    COLLECTIONS ||--o{ COLLECTION_DOCUMENTS : categorizes
    DOCUMENTS ||--o{ COLLECTION_DOCUMENTS : belongs_to
    DOCUMENTS ||--o{ PROCESSING_JOBS : triggers
```

---

## 3. Relational Table Specifications

### 3.1 `organizations`
Represents customer enterprise tenant workspaces.
- `id` (UUID, PK, `gen_random_uuid()`): Unique tenant identifier.
- `name` (TEXT, NOT NULL): Display name (e.g. "Acme Corp").
- `slug` (TEXT, NOT NULL, UNIQUE): URL-friendly workspace identifier.
- `tier` (TEXT, NOT NULL): Subscription tier (`enterprise`, `growth`, `starter`).
- `settings` (JSONB, NOT NULL): Feature flags, retention periods, OCR preferences.
- `created_at` / `updated_at` (TIMESTAMPTZ, NOT NULL).

### 3.2 `organization_members`
Associates `auth.users` with `organizations` and controls authorization roles.
- `id` (UUID, PK).
- `organization_id` (UUID, FK -> `organizations.id` ON DELETE CASCADE).
- `user_id` (UUID, FK -> `auth.users.id` ON DELETE CASCADE).
- `role` (ENUM: `owner`, `admin`, `analyst`, `viewer`).
- `created_at` (TIMESTAMPTZ).
- **Constraint:** `UNIQUE(organization_id, user_id)`.

### 3.3 `collections`
Logical groupings and taxonomic categorization for documents (e.g., "Legal & Contracts", "Procurement").
- `id` (UUID, PK).
- `organization_id` (UUID, FK -> `organizations.id` ON DELETE CASCADE).
- `name` (TEXT, NOT NULL).
- `description` (TEXT).
- `color` (TEXT, hex code).
- `is_default` (BOOLEAN).
- `created_by` (UUID, FK -> `auth.users.id`).
- `created_at` / `updated_at` (TIMESTAMPTZ).
- **Integrity Constraint:** `UNIQUE(id, organization_id)`.

### 3.4 `documents`
Core metadata and tracking record for all ingested files.
- `id` (UUID, PK).
- `organization_id` (UUID, FK -> `organizations.id` ON DELETE CASCADE).
- `name` (TEXT, NOT NULL): File name.
- `storage_path` (TEXT): Supabase Storage bucket path (`{org_id}/{doc_id}/{filename}`).
- `file_type` (ENUM: `PDF`, `DOCX`, `XLSX`, `SCAN`, `IMAGE`).
- `file_size_bytes` (BIGINT, NOT NULL).
- `pages` (INTEGER, NOT NULL DEFAULT 1).
- `status` (ENUM: `uploading`, `processing`, `processed`, `review_required`, `failed`).
- `confidence_score` (NUMERIC(5,2)): AI extraction confidence percentage (0.00 to 100.00).
- `extracted_entities_count` (INTEGER, NOT NULL DEFAULT 0).
- `extracted_metadata` (JSONB, NOT NULL DEFAULT '{}'): Extracted key-value entities, schema outputs, line items.
- `tags` (TEXT[], NOT NULL DEFAULT '{}').
- `uploaded_by` (UUID, FK -> `auth.users.id`).
- `created_at` / `updated_at` (TIMESTAMPTZ).
- **Integrity Constraint:** `UNIQUE(id, organization_id)`.
- **Immutability:** Organization ID mutation is blocked via trigger `tr_documents_prevent_tenant_mutation`.

### 3.5 `collection_documents`
Join table supporting many-to-many associations between collections and documents.
- `id` (UUID, PK).
- `organization_id` (UUID, FK -> `organizations.id` ON DELETE CASCADE).
- `collection_id` (UUID, NOT NULL).
- `document_id` (UUID, NOT NULL).
- `created_at` (TIMESTAMPTZ).
- **Composite Foreign Keys:**
  - `(collection_id, organization_id) REFERENCES collections(id, organization_id) ON DELETE CASCADE`
  - `(document_id, organization_id) REFERENCES documents(id, organization_id) ON DELETE CASCADE`
- **Constraint:** `UNIQUE(collection_id, document_id)`.

### 3.6 `processing_jobs`
Asynchronous job tracking for pipeline tasks (OCR, structured entity parsing, embeddings, redlining).
- `id` (UUID, PK).
- `organization_id` (UUID, FK -> `organizations.id` ON DELETE CASCADE).
- `document_id` (UUID, NOT NULL).
- `job_type` (ENUM: `ocr`, `schema_extraction`, `embedding`, `redline_compare`).
- `status` (ENUM: `pending`, `running`, `completed`, `failed`, `cancelled`).
- `progress` (INTEGER, 0 to 100).
- `error_message` (TEXT).
- `started_at` / `completed_at` / `created_at` (TIMESTAMPTZ).
- **Composite Foreign Key:** `(document_id, organization_id) REFERENCES documents(id, organization_id) ON DELETE CASCADE`.

### 3.7 `audit_events`
Append-only tamper-resistant log recording every user action, approval, and automated AI step.
- `id` (UUID, PK).
- `organization_id` (UUID, FK -> `organizations.id` ON DELETE CASCADE).
- `user_id` (UUID, FK -> `auth.users.id`).
- `actor_name` (TEXT, NOT NULL).
- `actor_avatar` (TEXT).
- `actor_role` (TEXT).
- `event_type` (ENUM: `upload`, `extraction`, `review`, `workflow`, `system`).
- `action` (TEXT, NOT NULL).
- `target` (TEXT, NOT NULL).
- `metadata` (JSONB).
- `created_at` (TIMESTAMPTZ).
- **Immutability:** No UPDATE or DELETE policies are granted on this table.

---

## 4. Multi-Tenant Row Level Security (RLS) Model

All tables have Row Level Security enabled. Cross-tenant access is strictly denied at the database engine level via security-definer helper functions:

```sql
create or replace function public.is_org_member(org_id uuid)
returns boolean language sql security definer set search_path = public, auth stable as $$
  select exists (
    select 1 from public.organization_members
    where organization_id = org_id and user_id = auth.uid()
  );
$$;

create or replace function public.is_org_editor(org_id uuid)
returns boolean language sql security definer set search_path = public, auth stable as $$
  select exists (
    select 1 from public.organization_members
    where organization_id = org_id and user_id = auth.uid() and role in ('owner', 'admin', 'analyst')
  );
$$;

create or replace function public.is_org_admin(org_id uuid)
returns boolean language sql security definer set search_path = public, auth stable as $$
  select exists (
    select 1 from public.organization_members
    where organization_id = org_id and user_id = auth.uid() and role in ('owner', 'admin')
  );
$$;

create or replace function public.is_org_owner(org_id uuid)
returns boolean language sql security definer set search_path = public, auth stable as $$
  select exists (
    select 1 from public.organization_members
    where organization_id = org_id and user_id = auth.uid() and role = 'owner'
  );
$$;
```

### Role Matrix:
- **`owner`**: Full workspace authority. Can manage billing, transfer ownership, assign admin roles, and delete the workspace.
- **`admin`**: Workspace management. Can invite analysts/viewers, manage collections, trigger pipelines, and configure integrations. Cannot demote or remove owners.
- **`analyst`**: Core operator. Can upload documents, create collections, trigger workflows, and review extractions. Cannot manage member roles or delete the organization.
- **`viewer`**: Read-only stakeholder. Can browse documents, view analytics, and inspect audit logs. Cannot upload, edit, or delete any records.

---

## 5. Storage Security & Path Isolation

### Storage Path Standard
All file uploads must strictly adhere to the path template:
`documents/{organization_id}/{document_id}/{filename}`

Validated by `storage_is_valid_path(name)`:
- Exactly 3 forward-slash-separated segments.
- Segment 1: Valid canonical 36-character hexadecimal UUID string (8-4-4-4-12) representing an existing tenant organization.
- Segment 2: Valid canonical 36-character hexadecimal UUID string (8-4-4-4-12) representing an existing document record.
- Segment 3: Safe filename (1–255 characters, no `..` traversal sequences, no control chars or slashes).

### Storage RLS Policies
The Supabase `storage.objects` table enforces:
1. **SELECT:** Strict 3-segment path structure (`storage_is_valid_path(name)`) AND active organization membership (`is_org_member(storage_extract_org_id(name))`).
2. **INSERT:** Strict path structure (`storage_is_valid_path(name)`), editor privileges (`is_org_editor(storage_extract_org_id(name))`), AND document existence validation (`storage_doc_matches_org(name)`).
3. **UPDATE:** Strict path structure, editor privileges, AND document-organization matching on both existing and replacement records. Cross-tenant and cross-document moves are strictly prohibited.
4. **DELETE:** Strict path structure AND (admin role or original uploader with editor privileges).
