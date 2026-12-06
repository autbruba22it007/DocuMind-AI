# DocuMind AI — Multi-Tenant Database Security & RLS Test Plan

## 1. Scope & Objective
This test plan provides an automated, repeatable security verification suite for DocuMind AI's PostgreSQL database and Supabase integration. It validates that tenant isolation, role-based access control (RBAC), and storage path boundaries are strictly enforced by the database engine, independently of the frontend application.

---

## 2. Security Test Matrix

| ID | Category | Scenario / Vector | Test Actor | Expected Result | Mitigation / Policy |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **TC-01** | Anonymous Access | Query `documents`, `collections`, `organizations` without auth token | `anon` role | 0 records returned. Zero data leaked. | RLS enabled; policies require `is_org_member()`. |
| **TC-02** | Unassociated User | Authenticated user with no organization membership queries documents | `authenticated` (unassigned) | 0 records returned across all tables. | `is_org_member(org_id)` returns false. |
| **TC-03** | Tenant Isolation | Member of Tenant Beta attempts to query Tenant Alpha documents | Tenant Beta member | 0 records returned. | Strict `organization_id` membership validation in RLS. |
| **TC-04** | Cross-Tenant Linking | Tenant Beta user links Tenant Alpha document to Tenant Beta collection | Tenant Beta member | Blocked by PostgreSQL Foreign Key violation. | Composite FK `(document_id, organization_id)` on `collection_documents`. |
| **TC-05** | Viewer Least-Privilege | User with `viewer` role attempts to insert or delete documents | `viewer` in Tenant Alpha | Operation rejected by RLS. | `is_org_editor(organization_id)` restricts write access to analyst, admin, owner. |
| **TC-06** | Privilege Escalation | Tenant Admin attempts to demote Owner or promote self to Owner | `admin` in Tenant Alpha | UPDATE rejected or no rows affected. | `organization_members` UPDATE policy restricts changes to non-owner roles. |
| **TC-07** | Tenant Hijacking | Tenant user attempts to change `organization_id` on an existing document or member | `owner` in Tenant Alpha | Transaction rejected with SQLSTATE 55000. | Trigger `tr_prevent_tenant_mutation` enforces strict immutability. |
| **TC-08** | Last-Owner Protection | Sole owner attempts to delete their membership or demote their role | `owner` in Tenant Alpha | Transaction rejected with SQLSTATE 23514. | Trigger `tr_protect_last_owner` ensures workspace is never orphaned. |
| **TC-09** | Audit Tampering | Tenant user attempts to spoof `user_id` in `audit_events` or delete logs | `analyst` in Tenant Alpha | INSERT with spoofed ID rejected (42501); DELETE fails (no policy). | `with check (user_id is null or user_id = auth.uid())` + immutability. |
| **TC-10** | Storage Isolation | User attempts to read or upload file outside their organization path | `viewer` or cross-tenant user | Access denied by Storage RLS. | `storage.objects` RLS policies using `storage_extract_org_id()` and `storage_doc_matches_org()`. |

---

## 3. How to Execute the Automated Test Suite

### 3.1 Database RLS Verification (SQL Test Suite)
The database test suite is implemented in [`supabase/tests/rls_security_tests.sql`](file:///d:/monst/back-project/DocuMind%20AI/supabase/tests/rls_security_tests.sql).

#### Execution Steps via Supabase CLI (Local Development)
```powershell
# 1. Start local Supabase instance
npx supabase start

# 2. Run the security verification test script inside a transaction
npx supabase db execute --file ./supabase/tests/rls_security_tests.sql
```

#### Execution Steps via Supabase Web Dashboard (Staging Database)
1. Open your Supabase project dashboard.
2. Navigate to the **SQL Editor**.
3. Open or paste the contents of `supabase/tests/rls_security_tests.sql`.
4. Click **Run**.
5. Observe the notice outputs confirming each assertion (57 verified assertions across 9 test groups):
   - `NOTICE: SUCCESS: Test 1.1: Anonymous user cannot read any documents`
   - `NOTICE: SUCCESS: Test 1.2: Anonymous user cannot read any collections`
   - `NOTICE: SUCCESS: Test 1.3: Anonymous user cannot read any organizations`
   - `NOTICE: SUCCESS: Test 1.4: Anonymous user cannot read any private storage objects`
   - `NOTICE: SUCCESS: Test 1.5: Anonymous document insert rejected by RLS`
   - `NOTICE: SUCCESS: Test 1.6: Anonymous execution of create_organization_with_owner rejected`
   - `NOTICE: SUCCESS: Test 2.1: Non-member sees 0 documents across all tenants`
   - `NOTICE: SUCCESS: Test 2.2: Non-member document insertion rejected by RLS`
   - `NOTICE: SUCCESS: Test 2.3: Non-member cannot read Tenant Alpha storage files`
   - `NOTICE: SUCCESS: Test 3.1: Org B member cannot read Org A documents`
   - `NOTICE: SUCCESS: Test 3.2: Composite foreign key specifically blocked cross-tenant document link`
   - `NOTICE: SUCCESS: Test 3.3: Org B member cannot read Org A storage objects`
   - `NOTICE: SUCCESS: Test 3.4: Org B member blocked from uploading to Org A storage path`
   - `NOTICE: SUCCESS: Test 4.1: Viewer can read authorized Org A documents`
   - `NOTICE: SUCCESS: Test 4.2: Document insert by Viewer rejected by RLS`
   - `NOTICE: SUCCESS: Test 4.3: Viewer cannot delete document`
   - `NOTICE: SUCCESS: Test 4.4: Storage upload by Viewer rejected by RLS`
   - `NOTICE: SUCCESS: Test 4.5: Analyst can successfully insert document in own organization`
   - `NOTICE: SUCCESS: Test 4.6: Analyst can upload storage object matching authorized document`
   - `NOTICE: SUCCESS: Test 4.7: Analyst rejected from uploading to foreign storage path`
   - `NOTICE: SUCCESS: Test 5.1: Admin cannot demote Owner`
   - `NOTICE: SUCCESS: Test 5.2: Admin cannot promote themselves to Owner`
   - `NOTICE: SUCCESS: Test 5.3: Admin cannot delete Owner membership`
   - `NOTICE: SUCCESS: Test 5.4: Admin cannot add new member with owner role`
   - `NOTICE: SUCCESS: Test 5.5: Admin cannot add new member with admin role`
   - `NOTICE: SUCCESS: Test 5.6: Admin can add permitted analyst role`
   - `NOTICE: SUCCESS: Test 5.7: Viewer rejected from managing organization members`
   - `NOTICE: SUCCESS: Test 6.1: Tenant-mutation trigger specifically blocked document organization_id change`
   - `NOTICE: SUCCESS: Test 6.2: Tenant-mutation trigger blocked member organization_id change`
   - `NOTICE: SUCCESS: Test 6.3: Last-owner protection trigger blocked sole owner self-demotion`
   - `NOTICE: SUCCESS: Test 6.4: Last-owner protection trigger blocked sole owner deletion`
   - `NOTICE: SUCCESS: Test 7.1: Audit event user_id spoofing specifically rejected by RLS`
   - `NOTICE: SUCCESS: Test 7.2: Audit event immutable; record persists after DELETE attempt`
   - `NOTICE: SUCCESS: Test 7.3: Audit event UPDATE blocked; action remains unchanged`
   - `NOTICE: SUCCESS: Test 8.1: create_organization_with_owner provisions organization and returns UUID`
   - `NOTICE: SUCCESS: Test 8.2: Provisioner atomically assigned owner role`
   - `NOTICE: SUCCESS: Test 8.3: Provisioning audit event recorded`
   - `NOTICE: SUCCESS: Test 8.4: Organization provisioning rejects invalid slug format`
   - `NOTICE: SUCCESS: Test 8.5: Organization provisioning rejects duplicate slug`
   - `NOTICE: SUCCESS: Test 9.1: storage_is_valid_path validates 3-segment UUID path`
   - `NOTICE: SUCCESS: Test 9.2: storage_is_valid_path rejects 2-segment path (missing document ID)`
   - `NOTICE: SUCCESS: Test 9.3: storage_is_valid_path rejects 4-segment path (extra subfolder)`
   - `NOTICE: SUCCESS: Test 9.4: storage_is_valid_path rejects non-UUID document segment`
   - `NOTICE: SUCCESS: Test 9.5: storage_is_valid_path rejects path traversal (..)`
   - `NOTICE: SUCCESS: Test 9.6: storage_extract_org_id parses valid organization UUID`
   - `NOTICE: SUCCESS: Test 9.7: storage_extract_org_id returns null for non-UUID path`
   - `NOTICE: SUCCESS: Test 9.8: storage_extract_doc_id parses valid document UUID`
   - `NOTICE: SUCCESS: Test 9.9: storage_extract_doc_id returns null for non-conforming path`
   - `NOTICE: SUCCESS: Test 9.10: storage_doc_matches_org confirms matching document in organization`
   - `NOTICE: SUCCESS: Test 9.11: storage_doc_matches_org rejects non-existent document UUID`
   - `NOTICE: SUCCESS: Test 9.12: Analyst upload with invalid document UUID rejected by Storage RLS`
   - `NOTICE: SUCCESS: Test 9.13: Analyst upload with non-UUID document path segment rejected by Storage RLS`
   - `NOTICE: SUCCESS: Test 9.14: Analyst upload without document ID rejected by Storage RLS`
   - `NOTICE: SUCCESS: Test 9.15: Analyst upload with extra path segment rejected by Storage RLS`
   - `NOTICE: SUCCESS: Test 9.16: RLS blocks moving storage object across tenant paths`
   - `NOTICE: SUCCESS: Test 9.17: Non-admin analyst cannot delete storage object owned by another member`
   - `NOTICE: SUCCESS: Test 9.18: Organization admin can delete files within organization storage path`
6. The entire script terminates with `ROLLBACK;`, leaving the database clean with zero dummy test records.

---

### 3.2 Supabase Storage Binary Integration Verification
Because Supabase Storage relies on an API gateway and S3 backend for binary chunking, MIME verification, and signed uploads, client-side binary testing is provided in [`scripts/test-storage.ts`](file:///d:/monst/back-project/DocuMind%20AI/scripts/test-storage.ts).

#### 3.2.1 Pure Helper Unit Verification (Phase 2.9)
Runs 24 in-memory unit tests validating URL guards (protocol, port, origin, and path sanitization) and hardened object-not-found classification (narrow allowlist, generic 404 rejection) without network requests or environment credentials:
```powershell
npm run test:storage:helpers
```

#### 3.2.2 Live Guarded Storage Suite Execution
```powershell
# Executes against configured Staging Supabase project
# Strictly requires BOTH confirmation flag AND expected staging URL:
$env:CONFIRM_STORAGE_TEST_ENV="staging"
$env:EXPECTED_STAGING_SUPABASE_URL="https://<your-staging-project-ref>.supabase.co"
npm run test:storage
```

#### Verified Vectors & Phase 2.9 Guarantees:
1. **Dual Staging URL Safeguard:** Validates both configured and expected URLs, strictly rejects credentials, query parameters, fragments, unencrypted remote HTTP, and malformed strings. Validates complete normalized origin (protocol, host, port) and paths before comparing. Aborts before any Supabase client creation or network call. Never exposes secrets.
2. **Narrow Allowlist Object-Not-Found Detection:** Requires both HTTP 404 and an explicit Storage object-level error message (`'object not found'`, `'object does not exist'`, `'key does not exist'`). Generic 404s, empty messages, `'User not found'`, and `'Resource not found'` are classified as inconclusive. Missing buckets, gateway failures, permission denials, and server/network errors are strictly differentiated and never pass as successful cleanup.
3. **Database-Verified Cleanup Authorization:** Inspects the PostgreSQL storage `DELETE` policy (`is_org_admin()`) and queries `organization_members` with an authenticated session to verify that the cleanup user holds role `'owner'` or `'admin'` in Tenant Alpha. Never assumes Owner has Admin permissions without DB verification. Never uses `service_role` keys.
4. **Documented HTTP 200 Empty-Array RLS Deletion Semantics:** Under PostgreSQL RLS, unauthorized `DELETE` statements match 0 rows and return `data: []`. Strictly distinguishes empty results from actual deletions (`data: [{ name: ... }]`). Requires verified physical download access to prove the file remains intact.
5. **Fixed 23-Test Catalog:** Exactly 23 pre-registered assertions tracked across every execution path (S1.1–S1.3, S2.0–S2.4, S3.1–S3.5, S4.1, S5.1–S5.3, S6.1–S6.5, S7.1). Failed prerequisites are explicitly logged as skipped, producing a non-zero exit code (`process.exitCode = 1`).
6. **Role-Based Operations:** Owner and Admin can upload and delete; Analyst can upload and delete own files; Viewer is read-only.
7. **Cross-Tenant Isolation:** User from Tenant B cannot upload into, download from, or list Tenant A folders.
8. **Strict Path Hierarchy:** Non-UUID paths, missing document IDs, extra subfolders, and path traversal attempts (`..`) are rejected.
9. **Guaranteed Teardown & Verification:** All tracked test objects created during the run are verified removed using an authenticated session. Uncleaned paths are retained and reported with non-zero exit code. Never touches un-tracked files.

---

### 3.3 Staging Test Account Provisioning (One-Time Staging Setup)
To execute authenticated storage tests against a live Staging or Local Supabase instance, seed the persistent test identities using [`supabase/tests/seed_staging_test_accounts.sql`](file:///d:/monst/back-project/DocuMind%20AI/supabase/tests/seed_staging_test_accounts.sql):

1. Open your Staging project in Supabase Dashboard.
2. Navigate to **SQL Editor**.
3. Run `supabase/tests/seed_staging_test_accounts.sql`.
4. This creates standard test users in `auth.users` with encrypted passwords (`TestPassword123!`), assigns them to Tenant Alpha and Tenant Beta, and provisions baseline document records.
5. **Security Notice:** Never execute `seed_staging_test_accounts.sql` on a production database. Never expose `service_role` secrets in frontend or repository code.
