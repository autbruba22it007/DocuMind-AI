# DocuMind AI

**AI-Powered Document Intelligence Platform**

DocuMind AI is an actively developing multi-tenant SaaS platform for ingesting, storing, and extracting structured intelligence from business documents. Built with React, TypeScript, Supabase, and Google Gemini AI, it provides organization-scoped document management, private cloud storage, and automated OCR/document extraction workflows.

> **Status:** Actively under development. Core authentication, document upload, extraction and dashboard functionality have been implemented. Additional product modules are planned.

---

## Current Features

- **Authentication & Organization-Based Access:** Email/password authentication with organization creation and role-based access (`owner`, `admin`, `analyst`, `viewer`).
- **Multi-Tenant Organization Isolation:** Strict tenant scoping across database queries, Row-Level Security (RLS) policies, and security helper functions.
- **Private Document Storage:** Tenant-isolated binary storage in Supabase Storage (`documents` bucket) using `{organization_id}/{document_id}/{filename}` paths and signed URLs.
- **Document Upload & Management:** Validated upload pipeline, status tracking, search, and document deletion.
- **Multi-Format Extraction:** Native and OCR extraction support for PDF, DOCX, XLSX, and supported image formats (PNG, JPEG, TIFF).
- **Gemini-Powered OCR & Document Processing:** Server-side extraction orchestrated by Supabase Edge Functions (`extract-document`) with extracted payloads stored in `document_contents`.
- **Document Preview & Download:** Secure signed-URL document preview and download flows.
- **Dashboard Metrics & Processing Activity:** Organization-scoped KPI cards, upload/extraction activity charts, pending-review counts, and recent activity feeds.

---

## Technology Stack

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, Lucide Icons
- **Backend & Database:** Supabase, PostgreSQL (with RLS and `SECURITY DEFINER` RPCs)
- **Serverless Compute:** Supabase Edge Functions (Deno)
- **AI & OCR:** Google Gemini AI
- **Deployment (Planned):** Vercel

---

## Architecture Overview

1. **Frontend (`src/`):** A React + TypeScript SPA built with Vite. Auth and active organization state are managed via `AuthContext` and `OrganizationContext`, while `documentService`, `aiService`, `metricsService`, `collectionService`, and `activityService` interact with Supabase over the browser client (`src/lib/supabase.ts`).
2. **Database & Security (`supabase/migrations/`):** PostgreSQL tables (`organizations`, `organization_members`, `documents`, `document_contents`, `collections`, `collection_documents`, `processing_jobs`, `audit_events`) enforce multi-tenant isolation via RLS policies, immutable-column triggers, and hardened RPC privileges.
3. **Private Storage (`documents` bucket):** All uploaded files are stored privately under organization-prefixed paths and accessed via short-lived signed URLs.
4. **Edge Functions & Gemini AI (`supabase/functions/`):** `extract-document` authenticates the caller JWT, claims extraction state atomically in PostgreSQL, processes PDF/DOCX/XLSX/image inputs (using Google Gemini AI for OCR/intelligence), and persists extracted results to `document_contents`.

---

## Project Structure

```text
DocuMind AI/
├── docs/                        # Architecture and security test documentation
├── public/                      # Static public assets
├── scripts/                     # Storage verification script (test-storage.ts)
├── src/
│   ├── components/
│   │   ├── auth/                # Sign-in, sign-up, and organization onboarding views
│   │   ├── layout/              # Header, sidebar, and global search modal
│   │   ├── overview/            # Dashboard KPIs, charts, upload, preview, and activity
│   │   ├── placeholder/         # Coming Soon views for planned modules
│   │   └── ui/                  # Reusable UI primitives
│   ├── contexts/                # AuthContext and OrganizationContext
│   ├── data/                    # Fallback/sample display data
│   ├── lib/                     # Supabase client configuration
│   ├── services/                # Document, AI, metrics, collection, and activity services
│   ├── types/                   # TypeScript domain and database types
│   ├── utils/                   # Client-side utility helpers
│   ├── App.tsx                  # Root application shell
│   └── main.tsx                 # Application entry point
├── supabase/
│   ├── functions/
│   │   ├── extract-document/    # Server-side document extraction & OCR Edge Function
│   │   └── gemini-connection-test/
│   ├── migrations/              # Forward-only PostgreSQL & Storage security migrations
│   ├── tests/                   # RLS, storage, and staging fixture verification scripts
│   └── config.jsonc             # Supabase project configuration
├── index.html                   # HTML entry point
├── package.json                 # Scripts and dependencies
├── vercel.json                  # Vercel SPA rewrite configuration
└── vite.config.ts               # Vite + React + Tailwind CSS configuration
```

---

## Local Development Setup

### Prerequisites
- Node.js (v20+ recommended) and `npm`
- Access to a configured Supabase project (staging or local)

### Commands

```bash
# Install dependencies
npm install

# Start the local development server
npm run dev

# Type-check and build for production
npm run build

# Type-check and build in staging mode
npm run build:staging

# Run linter
npm run lint
```

---

## Environment Configuration

Create an ignored local environment file (such as `.env.local` or `.env.staging.local`) with the required variables:

- `VITE_SUPABASE_URL` — Target Supabase project URL.
- `VITE_SUPABASE_ANON_KEY` — Target Supabase anonymous/publishable key (safe for browser use with RLS).
- `VITE_ENABLE_TEST_PERSONAS` — Optional boolean flag (`true` / `false`) to toggle staging test-persona UI helpers.

### Environment Hygiene
- Local credentials belong exclusively in ignored local environment files (`.env.local`, `.env.staging.local`).
- **Never** commit `.env.local` or `.env.staging.local`.
- `VITE_` variables are bundled into public browser code; never place `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, or private credentials in `VITE_` variables or frontend code.
- Edge Function secrets (`GEMINI_API_KEY`, etc.) must be configured server-side in Supabase secrets.

---

## Staging and Production Separation

DocuMind AI maintains separate Supabase projects for **staging** and **production**, with mode-specific environment files (`.env.staging` vs. `.env.production`). Current development, QA verification, and initial deployment preparation target the **staging** environment.

---

## Security Notes

- **Authenticated Access:** All workspace operations require an authenticated Supabase session; `create_organization_with_owner` and `log_audit_event` restrict execution to `authenticated` users.
- **Organization-Level Isolation:** RLS policies and `SECURITY DEFINER` membership helpers enforce tenant boundaries across `organizations`, `documents`, and `document_contents`.
- **Private Storage:** The `documents` bucket is non-public (`public = false`) and enforces organization-scoped path policies.
- **Server-Side AI Credentials:** `GEMINI_API_KEY` is stored and used strictly inside Supabase Edge Functions, never in the browser bundle.

---

## Current Development Status

Actively under development. Core authentication, document upload, extraction and dashboard functionality have been implemented. Additional product modules are planned.

---

## Screenshots

*Screenshots and UI walkthroughs will be added here as the interface is finalized.*

---

## Future Development

The following modules are **planned** and currently represented as Coming Soon placeholders in the navigation:

- **AI Assistant** *(Planned)*
- **Collections** *(Planned)*
- **Extraction Studio** *(Planned)*
- **Comparisons** *(Planned)*
- **Workflows** *(Planned)*
- **Analytics** *(Planned)*

---

## Project Links

- **GitHub Repository:** *TBD*
- **Live Demo:** *TBD*
