/**
 * DocuMind AI — Supabase Storage API Deletion Security Integration Test Suite
 * File: supabase/tests/storage/storage_api_deletion_tests.ts
 *
 * Description:
 * Validates Supabase Storage deletion authorization and multi-tenant boundary
 * enforcement through the official Supabase Storage API client.
 *
 * ARCHITECTURAL CONTEXT & WHY API TESTING IS REQUIRED:
 * Supabase Storage enforces a built-in protection trigger: `storage.protect_delete()`.
 * This trigger intentionally raises an exception whenever an application or test attempts
 * direct SQL `DELETE FROM storage.objects`. Consequently, all storage object deletions
 * MUST be executed via the Supabase Storage REST/Tus API.
 *
 * POSTGRESQL RLS DELETION SEMANTICS VIA STORAGE API:
 * In Supabase Storage, an unauthorized deletion request executed under Row Level Security:
 *   DELETE FROM storage.objects WHERE bucket_id = 'documents' AND name = ANY(...) AND <RLS_DELETE_POLICY>;
 * Because unauthorized callers fail the RLS DELETE policy, PostgreSQL deletes 0 rows.
 * The Supabase Storage API responds with HTTP 200 and an empty JSON array: `data: []`.
 * To prove security enforcement without false positives, this test suite strictly verifies:
 *   1. The API returned `data: []` or an authorization error (HTTP 400/401/403).
 *   2. An authorized member can immediately download the file, proving it was NOT removed.
 *
 * Conversely, for authorized deletions:
 *   1. The API responds with `error: null`.
 *   2. The API response `data` is an array containing the exact target object path.
 *      An empty array `[]` is rejected as proof of authorized deletion.
 *   3. Subsequent download verification returns a confirmed HTTP 404 (Object Not Found).
 *
 * SAFETY & RELIABILITY GUARANTEES:
 * 1. Dual URL Guard: Strictly validates configured vs. expected staging Supabase URLs.
 * 2. Staging Flag Guard: Refuses execution unless CONFIRM_STORAGE_TEST_ENV=staging is set.
 * 3. Mandatory Explicit Password: Requires TEST_USER_PASSWORD to be explicitly configured.
 *    No default or hardcoded fallback passwords exist in code.
 * 4. Narrow 404 Allowlist: Distinguishes object absence from bucket absence or network errors.
 * 5. Exception-Safe Storage API Cleanup: Teardown uses authenticated Admin/Owner Storage API calls only,
 *    handles unexpected thrown exceptions per object, and verifies each item individually.
 * 6. Fixed Catalog of Assertions: Exactly 11 assertions tracked across all code paths.
 * 7. Offline Unit Test Mode: Includes pure unit tests runnable via `--test-helpers`.
 *
 * USAGE:
 *   # Run pure helper unit tests (no network calls, no environment variables needed):
 *   node --experimental-strip-types supabase/tests/storage/storage_api_deletion_tests.ts --test-helpers
 *
 *   # Run full guarded integration tests against dedicated staging:
 *   $env:CONFIRM_STORAGE_TEST_ENV = "staging"
 *   $env:EXPECTED_STAGING_SUPABASE_URL = "https://<your-staging-project-ref>.supabase.co"
 *   $env:VITE_SUPABASE_URL = "https://<your-staging-project-ref>.supabase.co"
 *   $env:VITE_SUPABASE_ANON_KEY = "<your-staging-anon-key>"
 *   $env:TEST_USER_PASSWORD = "<your-staging-test-password>"
 *   node --experimental-strip-types supabase/tests/storage/storage_api_deletion_tests.ts
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../../../src/types/database'

// -----------------------------------------------------------------------------
// 1. ERROR CLASSIFICATION & HTTP 404 NARROW ALLOWLISTING
// -----------------------------------------------------------------------------
export type StorageErrorCategory =
  | 'object_not_found'
  | 'bucket_not_found'
  | 'permission_denied'
  | 'server_or_network_error'
  | 'inconclusive'

export interface StorageErrorClassification {
  isObjectNotFound: boolean
  isBucketNotFound: boolean
  isPermissionDenied: boolean
  isServerOrNetworkError: boolean
  category: StorageErrorCategory
  reason: string
}

/**
 * Classifies Supabase Storage download/inspection errors with high precision.
 * Distinguishes an individual missing object from a missing bucket, permission denial,
 * network glitch, or 500 server crash.
 */
export function classifyStorageDownloadError(error: unknown): StorageErrorClassification {
  if (!error) {
    return {
      isObjectNotFound: false,
      isBucketNotFound: false,
      isPermissionDenied: false,
      isServerOrNetworkError: false,
      category: 'inconclusive',
      reason: 'No error provided (operation succeeded or null error)',
    }
  }

  const errObj = error as {
    message?: string
    status?: number | string
    statusCode?: number | string
    error?: string
  }

  const rawMessage = String(errObj.message || '')
  const rawError = String(errObj.error || '')
  const message = rawMessage.toLowerCase()
  const errorName = rawError.toLowerCase()
  const combinedText = `${message} ${errorName}`.trim()
  const status = Number(errObj.status || errObj.statusCode || 0)

  // 1. Explicit Bucket Not Found / Bucket Missing
  if (
    combinedText.includes('bucket not found') ||
    combinedText.includes('bucket does not exist') ||
    combinedText.includes('nosuchbucket')
  ) {
    return {
      isObjectNotFound: false,
      isBucketNotFound: true,
      isPermissionDenied: false,
      isServerOrNetworkError: false,
      category: 'bucket_not_found',
      reason: `Bucket Missing / Not Found: "${rawMessage || rawError}"`,
    }
  }

  // 2. Permission Denied / Unauthorized (HTTP 401 / 403)
  if (
    status === 401 ||
    status === 403 ||
    combinedText.includes('unauthorized') ||
    combinedText.includes('permission denied') ||
    combinedText.includes('forbidden') ||
    combinedText.includes('row-level security') ||
    combinedText.includes('insufficient_privilege')
  ) {
    return {
      isObjectNotFound: false,
      isBucketNotFound: false,
      isPermissionDenied: true,
      isServerOrNetworkError: false,
      category: 'permission_denied',
      reason: `Permission Denied / Unauthorized (status: ${status}): "${rawMessage || rawError}"`,
    }
  }

  // 3. Server / Infrastructure Failures (HTTP 5xx, network drops)
  if (
    (status >= 500 && status < 600) ||
    combinedText.includes('internal server error') ||
    combinedText.includes('failed to fetch') ||
    combinedText.includes('fetch failed') ||
    combinedText.includes('networkerror') ||
    combinedText.includes('connection refused') ||
    combinedText.includes('econnrefused') ||
    combinedText.includes('etimedout') ||
    combinedText.includes('project not found') ||
    combinedText.includes('tenant not found')
  ) {
    return {
      isObjectNotFound: false,
      isBucketNotFound: false,
      isPermissionDenied: false,
      isServerOrNetworkError: true,
      category: 'server_or_network_error',
      reason: `Server/Infrastructure Error (status: ${status}): "${rawMessage || rawError}"`,
    }
  }

  // 4. Narrow, strictly allowlisted Object-Not-Found signatures
  const has404Status = status === 404
  const hasNarrowObjectNotFoundMessage =
    combinedText === 'object not found' ||
    combinedText.includes('object not found') ||
    combinedText === 'object does not exist' ||
    combinedText.includes('object does not exist') ||
    combinedText === 'key does not exist' ||
    combinedText.includes('key does not exist') ||
    combinedText.includes('nosuchkey')

  if (has404Status && hasNarrowObjectNotFoundMessage) {
    return {
      isObjectNotFound: true,
      isBucketNotFound: false,
      isPermissionDenied: false,
      isServerOrNetworkError: false,
      category: 'object_not_found',
      reason: `Confirmed Object Not Found (HTTP 404 with recognized message): "${rawMessage}"`,
    }
  }

  // 5. Ambiguous or unrecognized error
  const inconclusiveReason = has404Status
    ? `Inconclusive 404 response: missing recognized Storage object-not-found message (status: 404, message: "${rawMessage || rawError || 'empty'}")`
    : `Inconclusive storage response (status: ${status || 'unknown'}, message: "${rawMessage || rawError || 'unrecognized'}")`

  return {
    isObjectNotFound: false,
    isBucketNotFound: false,
    isPermissionDenied: false,
    isServerOrNetworkError: false,
    category: 'inconclusive',
    reason: inconclusiveReason,
  }
}

export function isObjectNotFoundError(error: unknown): boolean {
  return classifyStorageDownloadError(error).isObjectNotFound
}

/**
 * Validates whether an error represents a genuine security/authorization rejection
 * (HTTP 401, 403, or documented Supabase RLS / PostgreSQL permission error).
 */
export function isAuthorizationRejection(error: unknown): { isAuthRejection: boolean; reason: string } {
  if (!error) {
    return { isAuthRejection: false, reason: 'No error returned (unexpected operation success)' }
  }

  const classification = classifyStorageDownloadError(error)
  if (classification.isPermissionDenied) {
    return { isAuthRejection: true, reason: classification.reason }
  }

  const errObj = error as { message?: string; status?: number | string; statusCode?: number | string }
  const message = String(errObj.message || '').toLowerCase()
  const status = Number(errObj.status || errObj.statusCode || 0)

  if (status === 400 && (message.includes('invalid key') || message.includes('pattern') || message.includes('path'))) {
    return { isAuthRejection: true, reason: `Path Validation Rejection: ${errObj.message}` }
  }

  return {
    isAuthRejection: false,
    reason: `Unexpected non-authorization error (status: ${status || 'unknown'}, message: "${errObj.message || 'unknown'}")`,
  }
}

// -----------------------------------------------------------------------------
// 2. DUAL URL GUARD & COMPARISON
// -----------------------------------------------------------------------------
export interface UrlValidationResult {
  valid: boolean
  targetNormalized: string
  expectedNormalized: string
  error?: string
}

export function validateStagingUrl(
  urlStr: string,
  varName: string
): { valid: boolean; normalized: string; error?: string } {
  if (!urlStr || typeof urlStr !== 'string' || !urlStr.trim()) {
    return { valid: false, normalized: '', error: `${varName} is empty or not provided.` }
  }

  const trimmed = urlStr.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return {
      valid: false,
      normalized: '',
      error: `${varName} is malformed: "${trimmed}". Must be a valid URL (e.g. https://<project-ref>.supabase.co).`,
    }
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      normalized: '',
      error: `${varName} has unsupported protocol "${parsed.protocol}". Must use https: (or http: for localhost).`,
    }
  }

  if (parsed.protocol === 'http:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
    return {
      valid: false,
      normalized: '',
      error: `${varName} uses unencrypted http: protocol for non-localhost host "${parsed.hostname}". Staging and production URLs must use https:.`,
    }
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      normalized: '',
      error: `${varName} contains credentials (username/password), which is strictly forbidden.`,
    }
  }

  if (parsed.search && parsed.search !== '') {
    return {
      valid: false,
      normalized: '',
      error: `${varName} contains a query string ("${parsed.search}"), which is forbidden in Supabase project URLs.`,
    }
  }

  if (parsed.hash && parsed.hash !== '') {
    return {
      valid: false,
      normalized: '',
      error: `${varName} contains a fragment ("${parsed.hash}"), which is forbidden in Supabase project URLs.`,
    }
  }

  const cleanPath = parsed.pathname.replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '')
  const normalized = `${parsed.origin}${cleanPath}`.toLowerCase()

  return { valid: true, normalized }
}

export function validateAndCompareStagingUrls(
  configuredUrl: string,
  expectedStagingUrl: string
): UrlValidationResult {
  const targetCheck = validateStagingUrl(configuredUrl, 'Configured Target URL')
  if (!targetCheck.valid) {
    return { valid: false, targetNormalized: '', expectedNormalized: '', error: targetCheck.error }
  }

  const expectedCheck = validateStagingUrl(expectedStagingUrl, 'EXPECTED_STAGING_SUPABASE_URL')
  if (!expectedCheck.valid) {
    return {
      valid: false,
      targetNormalized: targetCheck.normalized,
      expectedNormalized: '',
      error: expectedCheck.error,
    }
  }

  if (targetCheck.normalized !== expectedCheck.normalized) {
    return {
      valid: false,
      targetNormalized: targetCheck.normalized,
      expectedNormalized: expectedCheck.normalized,
      error: `URL Mismatch: Configured target URL ("${targetCheck.normalized}") does not match EXPECTED_STAGING_SUPABASE_URL ("${expectedCheck.normalized}"). Aborting for safety.`,
    }
  }

  return {
    valid: true,
    targetNormalized: targetCheck.normalized,
    expectedNormalized: expectedCheck.normalized,
  }
}

// -----------------------------------------------------------------------------
// 3. FIXED TEST CATALOG (EXACTLY 11 ASSERTIONS)
// -----------------------------------------------------------------------------
export interface TestCatalogItem {
  id: string
  title: string
  status: 'pending' | 'passed' | 'failed' | 'skipped'
  detail: string
}

export const TEST_CATALOG: TestCatalogItem[] = [
  { id: 'DEL-PRE-1', title: 'Test DEL-PRE-1: Persona Authentication: All 5 test persona client sessions established', status: 'pending', detail: '' },
  { id: 'DEL-PRE-2', title: 'Test DEL-PRE-2: Fixture Preparation: Baseline test objects uploaded via authorized Storage API sessions', status: 'pending', detail: '' },
  { id: 'DEL-01',    title: 'Test DEL-01: Anonymous users cannot delete private files (rejected by Storage RLS / file intact)', status: 'pending', detail: '' },
  { id: 'DEL-02',    title: 'Test DEL-02: Non-members cannot delete organization files (rejected by Storage RLS / file intact)', status: 'pending', detail: '' },
  { id: 'DEL-03',    title: 'Test DEL-03: Viewers cannot delete organization files (rejected by Storage RLS / file intact)', status: 'pending', detail: '' },
  { id: 'DEL-04',    title: 'Test DEL-04: Analysts cannot delete files uploaded by other members (rejected by Storage RLS / file intact)', status: 'pending', detail: '' },
  { id: 'DEL-05',    title: 'Test DEL-05: Analysts can delete their own uploaded files (permitted by Storage DELETE uploader policy)', status: 'pending', detail: '' },
  { id: 'DEL-06',    title: 'Test DEL-06: Organization admins can delete files within organization (permitted by Storage DELETE admin policy)', status: 'pending', detail: '' },
  { id: 'DEL-07A',   title: 'Test DEL-07A: Cross-tenant deletion blocked (Org B owner cannot delete Org A analyst file)', status: 'pending', detail: '' },
  { id: 'DEL-07B',   title: 'Test DEL-07B: Cross-tenant deletion blocked (Org A analyst cannot delete Org B owner file)', status: 'pending', detail: '' },
  { id: 'DEL-CLEAN', title: 'Test DEL-CLEAN: Guaranteed Teardown: All tracked test fixtures removed exclusively via Storage API', status: 'pending', detail: '' },
]

export function recordPass(id: string, detail = ''): void {
  const t = TEST_CATALOG.find((item) => item.id === id)
  if (t) {
    t.status = 'passed'
    t.detail = detail
  }
  console.log(`  [PASS] ${t?.title || id}${detail ? ` (${detail})` : ''}`)
}

export function recordFail(id: string, detail: string): void {
  const t = TEST_CATALOG.find((item) => item.id === id)
  if (t) {
    t.status = 'failed'
    t.detail = detail
  }
  console.error(`  [FAIL] ${t?.title || id} -> ${detail}`)
  process.exitCode = 1
}

export function recordSkip(id: string, reason: string): void {
  const t = TEST_CATALOG.find((item) => item.id === id)
  if (t) {
    t.status = 'skipped'
    t.detail = reason
  }
  console.warn(`  [SKIP] ${t?.title || id} -> ${reason}`)
  process.exitCode = 1
}

// -----------------------------------------------------------------------------
// 4. TEST OBJECT TRACKING & FIXTURES
// -----------------------------------------------------------------------------
export const BUCKET_NAME = 'documents'

export const FIXTURES = {
  orgA: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  orgB: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  docA: 'd0ca0000-0000-0000-0000-000000000001',
  docB: 'd0cb0000-0000-0000-0000-000000000002',
  userOwnerA: {
    email: 'owner_a@test.local',
    password: process.env.TEST_USER_PASSWORD || '',
  },
  userAdminA: {
    email: 'admin_a@test.local',
    password: process.env.TEST_USER_PASSWORD || '',
  },
  userAnalystA: {
    email: 'analyst_a@test.local',
    password: process.env.TEST_USER_PASSWORD || '',
  },
  userViewerA: {
    email: 'viewer_a@test.local',
    password: process.env.TEST_USER_PASSWORD || '',
  },
  userOutsiderB: {
    email: 'outsider_b@test.local',
    password: process.env.TEST_USER_PASSWORD || '',
  },
}

export const createdStorageObjects: string[] = []

export function registerCreatedObject(path: string): void {
  if (!createdStorageObjects.includes(path)) {
    createdStorageObjects.push(path)
  }
}

export function unregisterCreatedObject(path: string): void {
  const index = createdStorageObjects.indexOf(path)
  if (index !== -1) {
    createdStorageObjects.splice(index, 1)
  }
}

export function generateTestFilename(prefix: string): string {
  const timestamp = Date.now()
  const randomSuffix = Math.random().toString(36).substring(2, 8)
  return `${prefix}_${timestamp}_${randomSuffix}.pdf`
}

// Minimal valid PDF binary header
export const dummyPdfBytes = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, // %PDF-1.4\n
  0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,                 // %binary\n
  0x25, 0x25, 0x45, 0x4f, 0x46, 0x0a,                 // %%EOF\n
])

// -----------------------------------------------------------------------------
// 5. DELETION ASSERTION HELPERS
// -----------------------------------------------------------------------------

/**
 * Asserts that an unauthorized deletion attempt was strictly blocked by RLS / Storage API.
 * Verifies:
 * - The deletion request returned either an explicit authorization rejection OR HTTP 200 with data: [].
 * - The target file is physically intact and downloadable by an authorized client.
 */
export async function assertUnauthorizedDeletionBlocked(params: {
  testId: string
  targetPath: string
  deleteData: unknown[] | null
  deleteError: unknown
  verifierClient: SupabaseClient<Database>
  verifierRole: string
}): Promise<void> {
  const { testId, targetPath, deleteData, deleteError, verifierClient, verifierRole } = params

  // 1. Verification download using the authorized owner/admin client
  let checkData: unknown = null
  let checkError: unknown = null
  try {
    const res = await verifierClient.storage
      .from(BUCKET_NAME)
      .download(targetPath)
    checkData = res.data
    checkError = res.error
  } catch (err) {
    checkError = err
  }

  // 2. Critical security check: did the file disappear?
  const classification = checkError ? classifyStorageDownloadError(checkError) : null

  if (classification?.isObjectNotFound) {
    unregisterCreatedObject(targetPath)
    recordFail(
      testId,
      `CRITICAL SECURITY BREACH: Unauthorized deletion succeeded! Target file confirmed missing (404 Not Found): ${targetPath}`
    )
    return
  }

  // 3. Verification download failed due to network/server/auth issue
  if (checkError) {
    recordFail(
      testId,
      `Inconclusive verification: Verification download by ${verifierRole} failed (${classification?.reason || (checkError as Error).message || 'Unknown'})`
    )
    return
  }

  if (!checkData) {
    recordFail(
      testId,
      `Inconclusive verification: Verification download by ${verifierRole} returned null payload`
    )
    return
  }

  // 4. File is confirmed intact. Now verify that deletion was legitimately rejected or filtered out.
  if (deleteError) {
    const { isAuthRejection, reason } = isAuthorizationRejection(deleteError)
    if (isAuthRejection) {
      recordPass(testId, `Recognized authorization rejection (${reason}) and file verified intact`)
    } else {
      recordFail(
        testId,
        `Deletion attempt failed with unexpected server/network error instead of authorization rejection: ${reason}`
      )
    }
    return
  }

  // 5. If deleteError is null, evaluate deleteData.
  // In Supabase Storage, unauthorized delete under PostgreSQL RLS produces 0 deleted rows,
  // returning HTTP 200 with an empty JSON array: data: [].
  if (Array.isArray(deleteData)) {
    if (deleteData.length === 0) {
      recordPass(
        testId,
        'Legitimate RLS filter: returned empty array (0 rows affected) and file verified intact'
      )
    } else {
      recordFail(
        testId,
        `CRITICAL SECURITY BREACH: Unauthorized deletion reported deleting ${deleteData.length} object(s): ${JSON.stringify(deleteData)}`
      )
    }
    return
  }

  recordFail(
    testId,
    `Unexpected deletion response format: data is not an array (type: ${typeof deleteData}, value: ${JSON.stringify(deleteData)})`
  )
}

/**
 * Asserts that an authorized deletion attempt succeeded.
 *
 * Requirements for PASS (Prompt Requirement 2):
 * - No API error.
 * - The returned data is an array.
 * - The array contains the exact expected object path.
 *   An empty response [] is NOT treated as proof of authorized deletion.
 * - The object is subsequently confirmed absent through a narrowly classified HTTP 404.
 */
export async function assertAuthorizedDeletionSucceeded(params: {
  testId: string
  targetPath: string
  deleteData: unknown[] | null
  deleteError: unknown
  verifierClient: SupabaseClient<Database>
  authorizedRole: string
}): Promise<void> {
  const { testId, targetPath, deleteData, deleteError, verifierClient, authorizedRole } = params

  // 1. Must not have an API error
  if (deleteError) {
    recordFail(
      testId,
      `Authorized deletion by ${authorizedRole} failed with error: ${(deleteError as Error).message || JSON.stringify(deleteError)}`
    )
    return
  }

  // 2. Returned data must be an array
  if (!Array.isArray(deleteData)) {
    recordFail(
      testId,
      `Authorized deletion failed: Response data is not an array, received ${typeof deleteData}: ${JSON.stringify(deleteData)}`
    )
    return
  }

  // 3. Do not treat an empty response as proof of authorized deletion
  if (deleteData.length === 0) {
    recordFail(
      testId,
      `Authorized deletion failed: Returned data array is empty (0 objects deleted, indicating RLS silent filter or no-op)`
    )
    return
  }

  // 4. Must contain the exact expected object path
  const containsTarget = deleteData.some((item) => {
    if (typeof item === 'string') {
      return item === targetPath
    }
    if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>
      return obj.name === targetPath || obj.Key === targetPath
    }
    return false
  })

  if (!containsTarget) {
    recordFail(
      testId,
      `Authorized deletion failed: Returned data does not contain expected object path "${targetPath}". Returned items: ${JSON.stringify(deleteData)}`
    )
    return
  }

  // 5. Post-deletion physical verification: Download must return confirmed 404
  let postCheckData: unknown = null
  let postCheckErr: unknown = null

  try {
    const res = await verifierClient.storage
      .from(BUCKET_NAME)
      .download(targetPath)
    postCheckData = res.data
    postCheckErr = res.error
  } catch (err) {
    postCheckErr = err
  }

  const classification = postCheckErr ? classifyStorageDownloadError(postCheckErr) : null

  if (classification?.isObjectNotFound) {
    unregisterCreatedObject(targetPath)
    recordPass(
      testId,
      `Verified deleted: API response confirmed path removal and subsequent download confirmed HTTP 404 absent by ${authorizedRole}`
    )
  } else if (postCheckData && !postCheckErr) {
    recordFail(
      testId,
      `Deletion verification failed: Target file still exists and was downloadable after delete call by ${authorizedRole}`
    )
  } else {
    recordFail(
      testId,
      `Inconclusive post-deletion check: Expected narrow HTTP 404 object-not-found, but got: ${classification?.reason || (postCheckErr as Error)?.message || 'Unknown response'}`
    )
  }
}

// -----------------------------------------------------------------------------
// 6. MAIN INTEGRATION TEST RUNNER
// -----------------------------------------------------------------------------
export async function runStorageApiDeletionIntegrationTests(): Promise<void> {
  const rawTargetUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || ''
  const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || ''
  const CONFIRM_ENV = process.env.CONFIRM_STORAGE_TEST_ENV
  const rawExpectedStagingUrl = process.env.EXPECTED_STAGING_SUPABASE_URL || ''
  const rawTestPassword = process.env.TEST_USER_PASSWORD || ''

  if (!rawTargetUrl || !SUPABASE_ANON_KEY) {
    console.error('[FATAL] Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY environment variables.')
    console.error('Please configure your .env.local file or set them in your terminal session.')
    process.exitCode = 1
    return
  }

  console.log('====================================================================')
  console.log('DocuMind AI — Storage API Deletion Security Integration Test Suite')
  console.log('====================================================================')
  console.log(`Target URL: ${rawTargetUrl}`)
  console.log('Bucket:     documents')
  console.log('Scope:      Deletion RLS Policies & API Enforcement (storage.protect_delete compliant)')
  console.log('--------------------------------------------------------------------')

  // Guard 1: Require explicit staging confirmation flag
  if (CONFIRM_ENV !== 'staging') {
    console.error('\n[SAFETY ABORT] Refusing to execute Storage deletion tests without explicit environment confirmation.')
    console.error('To protect production databases from accidental file deletion or account modifications,')
    console.error('this script strictly requires the following environment variables:')
    console.error('  CONFIRM_STORAGE_TEST_ENV=staging')
    console.error('  EXPECTED_STAGING_SUPABASE_URL=https://<your-staging-project-ref>.supabase.co')
    console.error('  TEST_USER_PASSWORD=<your-staging-test-password>')
    console.error('\nPlease verify that your target project is a dedicated STAGING instance, then set:')
    console.error('  $env:CONFIRM_STORAGE_TEST_ENV="staging"')
    console.error('  $env:EXPECTED_STAGING_SUPABASE_URL="https://<your-staging-project-ref>.supabase.co"')
    console.error('  $env:TEST_USER_PASSWORD="<your-staging-test-password>"')
    console.error('in PowerShell before running this script.\n')
    process.exitCode = 1
    return
  }

  // Guard 2: Require separate EXPECTED_STAGING_SUPABASE_URL variable
  if (!rawExpectedStagingUrl) {
    console.error('\n[SAFETY ABORT] Refusing to execute Storage deletion tests without EXPECTED_STAGING_SUPABASE_URL.')
    console.error('You must specify the expected staging project URL explicitly:')
    console.error('  $env:EXPECTED_STAGING_SUPABASE_URL="https://<your-staging-project-ref>.supabase.co"')
    process.exitCode = 1
    return
  }

  // Guard 3: Validate and compare URLs before ANY API requests
  const urlComparison = validateAndCompareStagingUrls(rawTargetUrl, rawExpectedStagingUrl)
  if (!urlComparison.valid) {
    console.error('\n[SAFETY ABORT] URL validation failed before making any Supabase requests:')
    console.error(`  ${urlComparison.error}`)
    process.exitCode = 1
    return
  }

  // Guard 4: Require explicit TEST_USER_PASSWORD (no hard-coded fallback)
  if (!rawTestPassword.trim()) {
    console.error('\n[SAFETY ABORT] Missing TEST_USER_PASSWORD environment variable.')
    console.error('For security compliance, default hard-coded passwords are strictly disallowed.')
    console.error('You must explicitly configure TEST_USER_PASSWORD in your environment before running integration tests:')
    console.error('  $env:TEST_USER_PASSWORD="<your-staging-test-password>"')
    console.error('Never commit passwords or authentication tokens to source control.\n')
    process.exitCode = 1
    return
  }

  const SUPABASE_URL = urlComparison.targetNormalized
  console.log(`[SAFETY CHECK PASSED] Target URL verified against EXPECTED_STAGING_SUPABASE_URL: ${SUPABASE_URL}`)
  console.log('[SAFETY CHECK PASSED] Staging safety confirmation and TEST_USER_PASSWORD verified.')

  // Populate fixture passwords from the validated environment variable
  FIXTURES.userOwnerA.password = rawTestPassword
  FIXTURES.userAdminA.password = rawTestPassword
  FIXTURES.userAnalystA.password = rawTestPassword
  FIXTURES.userViewerA.password = rawTestPassword
  FIXTURES.userOutsiderB.password = rawTestPassword

  // Create isolated clients for each test persona
  const anonClient = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY)

  const clientOwnerA = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const clientAdminA = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const clientAnalystA = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const clientViewerA = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const clientOutsiderB = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  // Paths created for deletion tests
  let ownerFilePath: string | null = null
  let analystFilePath: string | null = null
  let analystOwnPath: string | null = null
  let adminTargetPath: string | null = null
  let tenantBFilePath: string | null = null

  try {
    // -------------------------------------------------------------------------
    // STEP 1: Authenticate Personas (DEL-PRE-1)
    // -------------------------------------------------------------------------
    console.log('\n[Phase 1] Authenticating Distinct Persona Client Sessions')

    const [authOwner, authAdmin, authAnalyst, authViewer, authOutsider] = await Promise.all([
      clientOwnerA.auth.signInWithPassword({
        email: FIXTURES.userOwnerA.email,
        password: FIXTURES.userOwnerA.password,
      }),
      clientAdminA.auth.signInWithPassword({
        email: FIXTURES.userAdminA.email,
        password: FIXTURES.userAdminA.password,
      }),
      clientAnalystA.auth.signInWithPassword({
        email: FIXTURES.userAnalystA.email,
        password: FIXTURES.userAnalystA.password,
      }),
      clientViewerA.auth.signInWithPassword({
        email: FIXTURES.userViewerA.email,
        password: FIXTURES.userViewerA.password,
      }),
      clientOutsiderB.auth.signInWithPassword({
        email: FIXTURES.userOutsiderB.email,
        password: FIXTURES.userOutsiderB.password,
      }),
    ])

    const accountsReady = Boolean(
      authOwner.data?.session && !authOwner.error &&
      authAdmin.data?.session && !authAdmin.error &&
      authAnalyst.data?.session && !authAnalyst.error &&
      authViewer.data?.session && !authViewer.error &&
      authOutsider.data?.session && !authOutsider.error
    )

    if (!accountsReady) {
      recordFail('DEL-PRE-1', 'One or more test accounts failed authentication. Ensure staging accounts are provisioned.')
      throw new Error('Aborting test run due to missing test persona sessions.')
    } else {
      recordPass('DEL-PRE-1', 'All 5 persona sessions active (Owner A, Admin A, Analyst A, Viewer A, Outsider B)')
    }

    // -------------------------------------------------------------------------
    // STEP 2: Prepare Fixtures via Storage API (DEL-PRE-2)
    // -------------------------------------------------------------------------
    console.log('\n[Phase 2] Uploading Test Fixtures via Authorized API Sessions')

    // 2.1 Owner uploads file to Org A
    ownerFilePath = `${FIXTURES.orgA}/${FIXTURES.docA}/${generateTestFilename('owner_fixture')}`
    const { error: ownerUpErr } = await clientOwnerA.storage
      .from(BUCKET_NAME)
      .upload(ownerFilePath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    if (ownerUpErr) {
      recordFail('DEL-PRE-2', `Owner fixture upload failed: ${ownerUpErr.message}`)
      throw new Error('Aborting test run: Owner fixture upload failed.')
    }
    registerCreatedObject(ownerFilePath)

    // 2.2 Analyst uploads file to Org A
    analystFilePath = `${FIXTURES.orgA}/${FIXTURES.docA}/${generateTestFilename('analyst_fixture')}`
    const { error: analystUpErr } = await clientAnalystA.storage
      .from(BUCKET_NAME)
      .upload(analystFilePath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    if (analystUpErr) {
      recordFail('DEL-PRE-2', `Analyst fixture upload failed: ${analystUpErr.message}`)
      throw new Error('Aborting test run: Analyst fixture upload failed.')
    }
    registerCreatedObject(analystFilePath)

    // 2.3 Outsider B uploads file to Org B
    tenantBFilePath = `${FIXTURES.orgB}/${FIXTURES.docB}/${generateTestFilename('tenant_b_fixture')}`
    const { error: tenantBUpErr } = await clientOutsiderB.storage
      .from(BUCKET_NAME)
      .upload(tenantBFilePath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    if (tenantBUpErr) {
      recordFail('DEL-PRE-2', `Tenant B fixture upload failed: ${tenantBUpErr.message}`)
      throw new Error('Aborting test run: Tenant B fixture upload failed.')
    }
    registerCreatedObject(tenantBFilePath)

    recordPass('DEL-PRE-2', 'Uploaded 3 test fixtures across Tenant A and Tenant B via authorized Storage API')

    // -------------------------------------------------------------------------
    // TEST DEL-01: Anonymous Deletion Blocked (Req 5.1)
    // -------------------------------------------------------------------------
    console.log('\n[Phase 3] Negative Deletion Enforcement Tests')

    const { data: anonDelData, error: anonDelErr } = await anonClient.storage
      .from(BUCKET_NAME)
      .remove([ownerFilePath])

    await assertUnauthorizedDeletionBlocked({
      testId: 'DEL-01',
      targetPath: ownerFilePath,
      deleteData: anonDelData,
      deleteError: anonDelErr,
      verifierClient: clientOwnerA,
      verifierRole: 'Owner A',
    })

    // -------------------------------------------------------------------------
    // TEST DEL-02: Non-Member Deletion Blocked (Req 5.2)
    // Outsider B has no membership in Tenant Alpha
    // -------------------------------------------------------------------------
    const { data: nonMemberDelData, error: nonMemberDelErr } = await clientOutsiderB.storage
      .from(BUCKET_NAME)
      .remove([ownerFilePath])

    await assertUnauthorizedDeletionBlocked({
      testId: 'DEL-02',
      targetPath: ownerFilePath,
      deleteData: nonMemberDelData,
      deleteError: nonMemberDelErr,
      verifierClient: clientOwnerA,
      verifierRole: 'Owner A',
    })

    // -------------------------------------------------------------------------
    // TEST DEL-03: Viewer Deletion Blocked (Req 5.3)
    // Viewer A is an org member with read-only access (neither admin nor editor)
    // -------------------------------------------------------------------------
    const { data: viewerDelData, error: viewerDelErr } = await clientViewerA.storage
      .from(BUCKET_NAME)
      .remove([analystFilePath])

    await assertUnauthorizedDeletionBlocked({
      testId: 'DEL-03',
      targetPath: analystFilePath,
      deleteData: viewerDelData,
      deleteError: viewerDelErr,
      verifierClient: clientAnalystA,
      verifierRole: 'Analyst A',
    })

    // -------------------------------------------------------------------------
    // TEST DEL-04: Analyst Cannot Delete Other Users' Files (Req 5.4)
    // Analyst A is an editor, but not an admin, and is not the uploader/owner of ownerFilePath
    // -------------------------------------------------------------------------
    const { data: analystDelOwnerData, error: analystDelOwnerErr } = await clientAnalystA.storage
      .from(BUCKET_NAME)
      .remove([ownerFilePath])

    await assertUnauthorizedDeletionBlocked({
      testId: 'DEL-04',
      targetPath: ownerFilePath,
      deleteData: analystDelOwnerData,
      deleteError: analystDelOwnerErr,
      verifierClient: clientOwnerA,
      verifierRole: 'Owner A',
    })

    // -------------------------------------------------------------------------
    // TEST DEL-07A: Cross-Tenant Deletion Blocked (Org B Owner -> Org A analyst file)
    // -------------------------------------------------------------------------
    const { data: crossDelAData, error: crossDelAErr } = await clientOutsiderB.storage
      .from(BUCKET_NAME)
      .remove([analystFilePath])

    await assertUnauthorizedDeletionBlocked({
      testId: 'DEL-07A',
      targetPath: analystFilePath,
      deleteData: crossDelAData,
      deleteError: crossDelAErr,
      verifierClient: clientAnalystA,
      verifierRole: 'Analyst A',
    })

    // -------------------------------------------------------------------------
    // TEST DEL-07B: Cross-Tenant Deletion Blocked (Org A Analyst -> Org B owner file)
    // Uses the existing tenantBFilePath fixture
    // -------------------------------------------------------------------------
    if (!tenantBFilePath) {
      recordSkip('DEL-07B', 'Prerequisite fixture tenantBFilePath was not created')
    } else {
      const { data: crossDelBData, error: crossDelBErr } = await clientAnalystA.storage
        .from(BUCKET_NAME)
        .remove([tenantBFilePath])

      await assertUnauthorizedDeletionBlocked({
        testId: 'DEL-07B',
        targetPath: tenantBFilePath,
        deleteData: crossDelBData,
        deleteError: crossDelBErr,
        verifierClient: clientOutsiderB,
        verifierRole: 'Outsider B (Owner)',
      })
    }

    // -------------------------------------------------------------------------
    // TEST DEL-05: Analyst Can Delete Own Uploaded File (Req 5.5)
    // Permitted by Migration 2B DELETE policy uploader branch:
    //   public.is_org_editor(org_id) AND (owner = auth.uid() OR owner_id = auth.uid()::text)
    // -------------------------------------------------------------------------
    console.log('\n[Phase 4] Authorized Deletion Tests')

    analystOwnPath = `${FIXTURES.orgA}/${FIXTURES.docA}/${generateTestFilename('analyst_own_file')}`
    const { error: analystOwnUpErr } = await clientAnalystA.storage
      .from(BUCKET_NAME)
      .upload(analystOwnPath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    if (analystOwnUpErr) {
      recordFail('DEL-05', `Upload prerequisite for analyst own-file delete failed: ${analystOwnUpErr.message}`)
    } else {
      registerCreatedObject(analystOwnPath)

      const { data: analystOwnDelData, error: analystOwnDelErr } = await clientAnalystA.storage
        .from(BUCKET_NAME)
        .remove([analystOwnPath])

      await assertAuthorizedDeletionSucceeded({
        testId: 'DEL-05',
        targetPath: analystOwnPath,
        deleteData: analystOwnDelData,
        deleteError: analystOwnDelErr,
        verifierClient: clientAnalystA,
        authorizedRole: 'Analyst A',
      })
    }

    // -------------------------------------------------------------------------
    // TEST DEL-06: Organization Admin Can Delete Files Within Organization (Req 5.6)
    // Permitted by Migration 2B DELETE policy admin branch:
    //   public.is_org_admin(org_id)
    // Admin A deletes file uploaded by Analyst A (adminTargetPath)
    // -------------------------------------------------------------------------
    adminTargetPath = `${FIXTURES.orgA}/${FIXTURES.docA}/${generateTestFilename('analyst_for_admin_del')}`
    const { error: adminTargetUpErr } = await clientAnalystA.storage
      .from(BUCKET_NAME)
      .upload(adminTargetPath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    if (adminTargetUpErr) {
      recordFail('DEL-06', `Upload prerequisite for admin delete test failed: ${adminTargetUpErr.message}`)
    } else {
      registerCreatedObject(adminTargetPath)

      const { data: adminDelData, error: adminDelErr } = await clientAdminA.storage
        .from(BUCKET_NAME)
        .remove([adminTargetPath])

      await assertAuthorizedDeletionSucceeded({
        testId: 'DEL-06',
        targetPath: adminTargetPath,
        deleteData: adminDelData,
        deleteError: adminDelErr,
        verifierClient: clientAdminA,
        authorizedRole: 'Admin A',
      })
    }
  } finally {
    // -------------------------------------------------------------------------
    // STEP 5: Guaranteed Teardown via Storage API (DEL-CLEAN / Req 7)
    // Hardened Exception-Safe Individual Teardown Implementation
    // -------------------------------------------------------------------------
    console.log('\n[Phase 5] Guaranteed Teardown & Object Cleanup Verification (Storage API Only)')

    // Mark any unreached tests as skipped
    for (const test of TEST_CATALOG) {
      if (test.id !== 'DEL-CLEAN' && test.status === 'pending') {
        recordSkip(test.id, 'Test not reached due to prior failure or prerequisite abort')
      }
    }

    if (createdStorageObjects.length === 0) {
      recordPass('DEL-CLEAN', 'No objects remain to clean up; storage bucket is clean')
    } else {
      console.log(`  Cleaning up ${createdStorageObjects.length} registered test object(s) via Storage API...`)

      let cleanupErrors = 0
      const objectsToClean = [...createdStorageObjects]

      for (const targetPath of objectsToClean) {
        // Select appropriate administrative client for tenant path
        const isTenantA = targetPath.startsWith(FIXTURES.orgA)
        const isTenantB = targetPath.startsWith(FIXTURES.orgB)
        const cleanupClient = isTenantA ? clientAdminA : isTenantB ? clientOutsiderB : clientAdminA
        const cleanupActor = isTenantA ? 'Admin A' : isTenantB ? 'Outsider B' : 'Admin A'

        // 1. Attempt removal strictly via official Storage API (never SQL)
        try {
          const { error: remErr } = await cleanupClient.storage
            .from(BUCKET_NAME)
            .remove([targetPath])

          if (remErr) {
            console.error(`  [WARN] ${cleanupActor} remove call returned error for "${targetPath}": ${remErr.message}`)
            cleanupErrors++
          }
        } catch (thrownRemoveErr) {
          console.error(
            `  [EXCEPTION] Unexpected error during ${cleanupActor} remove call for "${targetPath}":`,
            (thrownRemoveErr as Error).message || thrownRemoveErr
          )
          cleanupErrors++
        }

        // 2. Individually verify absence via download with narrow HTTP 404 classification
        try {
          const { data: verifyData, error: verifyErr } = await cleanupClient.storage
            .from(BUCKET_NAME)
            .download(targetPath)

          const classification = verifyErr ? classifyStorageDownloadError(verifyErr) : null

          if (classification?.isObjectNotFound) {
            unregisterCreatedObject(targetPath)
            console.log(`  [CONFIRMED REMOVED via 404] ${targetPath}`)
          } else if (verifyData && !verifyErr) {
            cleanupErrors++
            console.error(`  [LEAK DETECTED] Object still persists after cleanup: ${targetPath}`)
          } else {
            cleanupErrors++
            console.error(
              `  [INCONCLUSIVE CLEANUP] Verification download for "${targetPath}" failed with non-404 status: ${classification?.reason || (verifyErr as Error)?.message || 'Unknown'}`
            )
          }
        } catch (thrownVerifyErr) {
          cleanupErrors++
          console.error(
            `  [EXCEPTION] Unexpected error verifying cleanup absence for "${targetPath}":`,
            (thrownVerifyErr as Error).message || thrownVerifyErr
          )
        }
      }

      if (cleanupErrors === 0 && createdStorageObjects.length === 0) {
        recordPass('DEL-CLEAN', 'All created test objects verified removed (404 Not Found) via Storage API')
      } else {
        recordFail(
          'DEL-CLEAN',
          `Teardown incomplete: ${createdStorageObjects.length} object(s) could not be verified cleaned up (${cleanupErrors} error(s) encountered)`
        )
      }
    }

    // Print Final Test Execution Summary
    console.log('\n====================================================================')
    console.log('STORAGE DELETION API TEST EXECUTION SUMMARY')
    console.log('====================================================================')
    const passed = TEST_CATALOG.filter((t) => t.status === 'passed').length
    const failed = TEST_CATALOG.filter((t) => t.status === 'failed').length
    const skipped = TEST_CATALOG.filter((t) => t.status === 'skipped').length
    const total = TEST_CATALOG.length

    for (const t of TEST_CATALOG) {
      const tag = t.status === 'passed' ? '[PASS]' : t.status === 'failed' ? '[FAIL]' : '[SKIP]'
      console.log(`  ${tag} ${t.id}: ${t.title}${t.detail ? ` (${t.detail})` : ''}`)
    }

    console.log('--------------------------------------------------------------------')
    console.log(`TOTAL: ${total} assertions | PASSED: ${passed} | FAILED: ${failed} | SKIPPED: ${skipped}`)
    console.log('====================================================================')

    if (failed > 0 || skipped > 0) {
      process.exitCode = 1
    }
  }
}

// -----------------------------------------------------------------------------
// 7. OFFLINE UNIT TESTS FOR HELPER FUNCTIONS (--test-helpers)
// -----------------------------------------------------------------------------
export async function runDeletionHelperUnitTests(): Promise<void> {
  console.log('====================================================================')
  console.log('DocuMind AI — Storage Deletion Helper Unit Test Suite')
  console.log('====================================================================')

  let passed = 0
  let failed = 0

  function assertUnit(condition: boolean, title: string): void {
    if (condition) {
      console.log(`  [PASS] ${title}`)
      passed++
    } else {
      console.error(`  [FAIL] ${title}`)
      failed++
      process.exitCode = 1
    }
  }

  // 1. Error Classification Unit Tests
  console.log('\n[Unit Tests: Object-Not-Found & Error Classification]')
  assertUnit(
    isObjectNotFoundError({ status: 404, message: 'Object not found' }),
    'Unit 1.1: HTTP 404 with "Object not found" is confirmed object not found'
  )
  assertUnit(
    !isObjectNotFoundError({ status: 404, message: 'User not found' }),
    'Unit 1.2: HTTP 404 with "User not found" is not object not found'
  )
  assertUnit(
    !isObjectNotFoundError({ status: 404, message: 'Resource not found' }),
    'Unit 1.3: HTTP 404 with "Resource not found" is not object not found'
  )
  assertUnit(
    !isObjectNotFoundError({ status: 404, message: '' }),
    'Unit 1.4: HTTP 404 with empty message is inconclusive (not object not found)'
  )
  assertUnit(
    classifyStorageDownloadError({ status: 404, message: 'Bucket not found' }).isBucketNotFound,
    'Unit 1.5: HTTP 404 with "Bucket not found" is categorized as bucket not found'
  )
  assertUnit(
    classifyStorageDownloadError({ status: 403, message: 'Unauthorized' }).isPermissionDenied,
    'Unit 1.6: HTTP 403 is permission denied'
  )
  assertUnit(
    classifyStorageDownloadError({ status: 500, message: 'Internal Server Error' }).isServerOrNetworkError,
    'Unit 1.7: HTTP 500 is server/infrastructure error'
  )
  assertUnit(
    classifyStorageDownloadError(null).category === 'inconclusive',
    'Unit 1.8: Null error produces inconclusive classification'
  )

  // 2. URL Validation Unit Tests
  console.log('\n[Unit Tests: URL Validation & Guard]')
  assertUnit(
    validateAndCompareStagingUrls('https://project.supabase.co', 'https://project.supabase.co').valid,
    'Unit 2.1: Matching HTTPS URLs pass validation'
  )
  assertUnit(
    validateAndCompareStagingUrls('https://project.supabase.co/', 'https://project.supabase.co').valid,
    'Unit 2.2: Trailing slash differences normalize and pass'
  )
  assertUnit(
    validateAndCompareStagingUrls('https://PROJECT.supabase.co', 'https://project.supabase.co').valid,
    'Unit 2.3: Case differences normalize and pass'
  )
  assertUnit(
    !validateStagingUrl('http://staging.example.com', 'test').valid,
    'Unit 2.4: Unencrypted HTTP on remote host rejected'
  )
  assertUnit(
    validateStagingUrl('http://localhost:54321', 'test').valid,
    'Unit 2.5: HTTP on localhost permitted'
  )
  assertUnit(
    !validateStagingUrl('https://user:pass@project.supabase.co', 'test').valid,
    'Unit 2.6: Embedded credentials rejected'
  )
  assertUnit(
    !validateStagingUrl('https://project.supabase.co?token=123', 'test').valid,
    'Unit 2.7: Query strings rejected'
  )
  assertUnit(
    !validateStagingUrl('https://project.supabase.co#fragment', 'test').valid,
    'Unit 2.8: URL fragments rejected'
  )
  assertUnit(
    !validateAndCompareStagingUrls('https://prod.supabase.co', 'https://staging.supabase.co').valid,
    'Unit 2.9: Mismatched target and expected URLs fail comparison'
  )

  // 3. Authorized Deletion Validation Logic Unit Tests
  console.log('\n[Unit Tests: Authorized Deletion Response Verification Logic]')
  const dummyClient = {} as SupabaseClient<Database>

  // Helper tester to check that assertAuthorizedDeletionSucceeded enforces all requirements
  let lastTestStatus = ''
  let lastTestDetail = ''
  const origRecordFail = recordFail
  const origRecordPass = recordPass

  // Override recordFail / recordPass temporarily for unit testing
  // @ts-expect-error Mocking for test harness
  recordFail = (_id: string, detail: string) => {
    lastTestStatus = 'failed'
    lastTestDetail = detail
  }
  // @ts-expect-error Mocking for test harness
  recordPass = (_id: string, detail: string) => {
    lastTestStatus = 'passed'
    lastTestDetail = detail
  }

  try {
    // Unit 3.1: Rejection if deleteData is not an array
    await assertAuthorizedDeletionSucceeded({
      testId: 'UNIT-DEL-DATA-1',
      targetPath: 'org/doc/file.pdf',
      deleteData: null,
      deleteError: null,
      verifierClient: dummyClient,
      authorizedRole: 'Admin',
    })
    assertUnit(
      lastTestStatus === 'failed' && lastTestDetail.includes('not an array'),
      'Unit 3.1: Null or non-array deleteData is strictly rejected'
    )

    // Unit 3.2: Rejection if deleteData is an empty array []
    await assertAuthorizedDeletionSucceeded({
      testId: 'UNIT-DEL-DATA-2',
      targetPath: 'org/doc/file.pdf',
      deleteData: [],
      deleteError: null,
      verifierClient: dummyClient,
      authorizedRole: 'Admin',
    })
    assertUnit(
      lastTestStatus === 'failed' && lastTestDetail.includes('empty'),
      'Unit 3.2: Empty deleteData array [] is strictly rejected (not treated as deletion)'
    )

    // Unit 3.3: Rejection if deleteData does not contain targetPath
    await assertAuthorizedDeletionSucceeded({
      testId: 'UNIT-DEL-DATA-3',
      targetPath: 'org/doc/file.pdf',
      deleteData: [{ name: 'org/doc/other.pdf' }],
      deleteError: null,
      verifierClient: dummyClient,
      authorizedRole: 'Admin',
    })
    assertUnit(
      lastTestStatus === 'failed' && lastTestDetail.includes('does not contain expected object path'),
      'Unit 3.3: deleteData missing exact targetPath is strictly rejected'
    )
  } finally {
    // Restore original recorders
    recordFail = origRecordFail
    recordPass = origRecordPass
  }

  console.log('--------------------------------------------------------------------')
  console.log(`HELPER UNIT TESTS SUMMARY: ${passed}/${passed + failed} passed | ${failed} failed`)
  console.log('====================================================================')
}

// -----------------------------------------------------------------------------
// 8. ENTRY POINT
// -----------------------------------------------------------------------------
const isHelperUnitTestMode = process.argv.includes('--test-helpers')

if (isHelperUnitTestMode) {
  runDeletionHelperUnitTests().catch((err) => {
    console.error('[FATAL HELPER TEST ERROR]', err)
    process.exitCode = 1
  })
} else {
  runStorageApiDeletionIntegrationTests().catch((err) => {
    console.error('[FATAL UNCAUGHT ERROR]', err)
    process.exitCode = 1
  })
}
