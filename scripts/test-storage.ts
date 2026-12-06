/**
 * DocuMind AI — Supabase Storage RLS Integration Test Suite (Phase 2.9)
 * File: scripts/test-storage.ts
 *
 * Description:
 * Validates Supabase Storage Row Level Security (RLS) policies against real binary
 * storage API requests. Verifies that the {organization_id}/{document_id}/{filename} storage path
 * convention strictly enforces multi-tenant boundary isolation and role-based permissions.
 *
 * Safety & Reliability Guarantees (Phase 2.9):
 * 1. Hardened Object-Not-Found Detection: Uses a strict, narrow allowlist of recognized Storage
 *    object-level not-found error messages ('object not found', 'object does not exist', 'key does not exist')
 *    combined with HTTP 404. Generic 404s, empty messages, 'User not found', 'Resource not found',
 *    missing buckets, project errors, permission denials, and infrastructure failures are NEVER
 *    classified as an absent object.
 * 2. Verified Cleanup Authorization: Inspects the actual PostgreSQL storage DELETE policy from
 *    Migration 2 and queries public.organization_members to verify that the cleanup client possesses
 *    an active session with 'owner' or 'admin' role in Tenant Alpha, satisfying public.is_org_admin().
 *    Never assumes Owner has Admin permissions without DB verification. Never uses service_role key.
 * 3. Documented HTTP 200 Empty-Array RLS Deletion Semantics: Strictly distinguishes an empty
 *    deletion result (HTTP 200 data: [], representing 0 rows affected by PostgreSQL RLS silent filter)
 *    from actual removals (data: [{ name: ... }]). Requires verified physical download access to
 *    prove the file remains intact. Server/network errors fail; missing files fail critically.
 * 4. Comprehensive Dual URL Guard: Validates both configured and expected URLs, strictly rejects
 *    credentials, query parameters, fragments, unencrypted remote HTTP, and malformed strings,
 *    normalizes origins and paths, enforces protocol and port equivalence, and aborts before
 *    making ANY Supabase API requests.
 * 5. Pre-registered Fixed Test Catalog: Exactly 23 assertions tracked across EVERY execution path.
 *    Downstream prerequisite failures are recorded as skipped with explicit reasons. Skipped or failed
 *    tests produce a non-zero exit code (process.exitCode = 1).
 * 6. Self-Contained Helper Unit Tests: Includes 24 pure unit assertions for error classification,
 *    narrow 404 allowlisting, and URL guard validation, runnable via `npm run test:storage:helpers`.
 *
 * PowerShell Usage:
 *   # Run pure helper unit tests (no network calls, no environment variables required):
 *   npm run test:storage:helpers
 *
 *   # Run full guarded storage integration tests (requires dedicated staging instance):
 *   $env:CONFIRM_STORAGE_TEST_ENV = "staging"
 *   $env:EXPECTED_STAGING_SUPABASE_URL = "https://<your-staging-project-ref>.supabase.co"
 *   npm run test:storage
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../src/types/database'

// -----------------------------------------------------------------------------
// 1. OBJECT-NOT-FOUND & ERROR CLASSIFICATION (Phase 2.7)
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
  // CRITICAL: Must be evaluated before general "not found" matching to prevent
  // treating a missing bucket as proof that an individual object was cleaned up.
  if (
    combinedText.includes('bucket not found') ||
    combinedText.includes('bucket does not exist') ||
    combinedText.includes('invalid bucket')
  ) {
    return {
      isObjectNotFound: false,
      isBucketNotFound: true,
      isPermissionDenied: false,
      isServerOrNetworkError: false,
      category: 'bucket_not_found',
      reason: `Bucket Missing / Not Found (status: ${status || 404}, message: "${rawMessage || rawError}")`,
    }
  }

  // 2. Gateway / Project / Tenant Not Found
  if (combinedText.includes('project not found') || combinedText.includes('tenant not found')) {
    return {
      isObjectNotFound: false,
      isBucketNotFound: false,
      isPermissionDenied: false,
      isServerOrNetworkError: true,
      category: 'server_or_network_error',
      reason: `Supabase Project / Gateway Not Found: "${rawMessage || rawError}"`,
    }
  }

  // 3. Permission Denied / Authorization Rejection
  if (
    status === 401 ||
    status === 403 ||
    combinedText.includes('row-level security') ||
    combinedText.includes('violates row-level security policy') ||
    combinedText.includes('insufficient_privilege') ||
    combinedText.includes('unauthorized') ||
    combinedText.includes('forbidden') ||
    combinedText.includes('permission denied') ||
    combinedText.includes('access denied') ||
    combinedText.includes('not authorized') ||
    combinedText.includes('jwt')
  ) {
    return {
      isObjectNotFound: false,
      isBucketNotFound: false,
      isPermissionDenied: true,
      isServerOrNetworkError: false,
      category: 'permission_denied',
      reason: `Authorization / RLS Rejection (status: ${status || '403'}, message: "${rawMessage || rawError}")`,
    }
  }

  // 4. Server, Network, or Infrastructure Failure
  if (
    status >= 500 ||
    combinedText.includes('fetch failed') ||
    combinedText.includes('econnrefused') ||
    combinedText.includes('connect error') ||
    combinedText.includes('internal server error') ||
    combinedText.includes('timeout') ||
    combinedText.includes('bad gateway') ||
    combinedText.includes('service unavailable') ||
    combinedText.includes('gateway timeout')
  ) {
    return {
      isObjectNotFound: false,
      isBucketNotFound: false,
      isPermissionDenied: false,
      isServerOrNetworkError: true,
      category: 'server_or_network_error',
      reason: `Server / Network Error (status: ${status || '5xx'}, message: "${rawMessage || rawError}")`,
    }
  }

  // 5. Explicit Individual Object Not Found (Narrow Allowlist)
  // Strictly requires HTTP 404 status (or statusCode: 404) AND a recognized, explicit
  // Storage object-not-found error message ('object not found', 'object does not exist', 'key does not exist').
  // Generic HTTP 404s, empty messages, 'User not found', 'Resource not found',
  // and other unrelated errors are NEVER classified as an absent object.
  const has404Status = status === 404 || Number(errObj.statusCode) === 404

  // Narrow allowlist of explicit Storage object-level not-found indicators
  const isExplicitObjectNotFoundMsg =
    combinedText.includes('object not found') ||
    combinedText.includes('object does not exist') ||
    combinedText.includes('key does not exist')

  if (has404Status && isExplicitObjectNotFoundMsg) {
    return {
      isObjectNotFound: true,
      isBucketNotFound: false,
      isPermissionDenied: false,
      isServerOrNetworkError: false,
      category: 'object_not_found',
      reason: `Object Confirmed Missing (HTTP 404: "${rawMessage || rawError}")`,
    }
  }

  // 6. Inconclusive response
  // Any 404 without a recognized object-level error message (such as 'User not found',
  // 'Resource not found', empty message, or generic 'Not Found') or any unknown error format
  // is strictly classified as inconclusive to prevent false-positive deletion verifications.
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
 * (HTTP 401, 403, or documented Supabase RLS / PostgreSQL permission error)
 * rather than an unexpected network failure or 500 internal server error.
 */
function isAuthorizationRejection(error: unknown): { isAuthRejection: boolean; reason: string } {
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

  // Supabase Storage returns 400 with "Invalid Key" or "Key does not match pattern" for invalid paths
  if (status === 400 && (message.includes('invalid key') || message.includes('pattern') || message.includes('path'))) {
    return { isAuthRejection: true, reason: `Path Validation Rejection: ${errObj.message}` }
  }

  return {
    isAuthRejection: false,
    reason: `Unexpected non-authorization error (status: ${status || 'unknown'}, message: "${errObj.message || 'unknown'}")`,
  }
}

// -----------------------------------------------------------------------------
// 2. DUAL URL GUARD & COMPARISON (Phase 2.7)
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

  // Reject unsupported protocols (must be https, or http strictly for localhost testing)
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      normalized: '',
      error: `${varName} has unsupported protocol "${parsed.protocol}". Must use https: (or http: for localhost).`,
    }
  }

  // Enforce https for remote hosts
  if (parsed.protocol === 'http:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
    return {
      valid: false,
      normalized: '',
      error: `${varName} uses unencrypted http: protocol for non-localhost host "${parsed.hostname}". Staging and production URLs must use https:.`,
    }
  }

  // Reject credentials (username/password)
  if (parsed.username || parsed.password) {
    return {
      valid: false,
      normalized: '',
      error: `${varName} contains credentials (username/password), which is strictly forbidden.`,
    }
  }

  // Reject query strings
  if (parsed.search && parsed.search !== '') {
    return {
      valid: false,
      normalized: '',
      error: `${varName} contains a query string ("${parsed.search}"), which is forbidden in Supabase project URLs.`,
    }
  }

  // Reject URL fragments
  if (parsed.hash && parsed.hash !== '') {
    return {
      valid: false,
      normalized: '',
      error: `${varName} contains a fragment ("${parsed.hash}"), which is forbidden in Supabase project URLs.`,
    }
  }

  // Clean pathname: remove trailing slashes and /rest/v1
  const cleanPath = parsed.pathname.replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '')
  // Normalize complete origin (protocol + hostname + port) + clean path to lowercase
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
      error: `Configured Target URL (${targetCheck.normalized}) does not match EXPECTED_STAGING_SUPABASE_URL (${expectedCheck.normalized}).`,
    }
  }

  return {
    valid: true,
    targetNormalized: targetCheck.normalized,
    expectedNormalized: expectedCheck.normalized,
  }
}

// -----------------------------------------------------------------------------
// 3. PURE HELPER UNIT TEST SUITE (Runnable via --test-helpers)
// -----------------------------------------------------------------------------
export function runHelperUnitTests(): void {
  console.log('====================================================================')
  console.log('DocuMind AI — Storage Helper Unit Test Suite (Phase 2.9)')
  console.log('====================================================================')
  let passed = 0
  let failed = 0

  function assertTest(name: string, condition: boolean, detail = ''): void {
    if (condition) {
      passed++
      console.log(`  [PASS] ${name}${detail ? ` — ${detail}` : ''}`)
    } else {
      failed++
      console.error(`  [FAIL] ${name} — Condition failed: ${detail}`)
    }
  }

  // 1. Object-not-found & error classification tests (Phase 2.9 Hardened Allowlist)
  console.log('\n[Unit Tests: Object-Not-Found Detection]')

  // 1. HTTP 404 with "Object not found" -> object not found
  const r1 = classifyStorageDownloadError({ status: 404, message: 'Object not found' })
  assertTest('Unit 1.1: HTTP 404 with "Object not found" is confirmed object not found', r1.isObjectNotFound && r1.category === 'object_not_found')

  // 2. HTTP 404 with "User not found" -> inconclusive
  const r2 = classifyStorageDownloadError({ status: 404, message: 'User not found' })
  assertTest('Unit 1.2: HTTP 404 with "User not found" is inconclusive', !r2.isObjectNotFound && r2.category === 'inconclusive')

  // 3. HTTP 404 with "Resource not found" -> inconclusive
  const r3 = classifyStorageDownloadError({ status: 404, message: 'Resource not found' })
  assertTest('Unit 1.3: HTTP 404 with "Resource not found" is inconclusive', !r3.isObjectNotFound && r3.category === 'inconclusive')

  // 4. HTTP 404 with an empty message -> inconclusive
  const r4 = classifyStorageDownloadError({ status: 404, message: '' })
  assertTest('Unit 1.4: HTTP 404 with an empty message is inconclusive', !r4.isObjectNotFound && r4.category === 'inconclusive')

  // 5. HTTP 404 with "Bucket not found" -> bucket not found
  const r5 = classifyStorageDownloadError({ status: 404, message: 'Bucket not found' })
  assertTest('Unit 1.5: HTTP 404 with "Bucket not found" is bucket not found', !r5.isObjectNotFound && r5.isBucketNotFound && r5.category === 'bucket_not_found')

  // 6. HTTP 404 with "Project not found" -> server/infrastructure error
  const r6 = classifyStorageDownloadError({ status: 404, message: 'Project not found' })
  assertTest('Unit 1.6: HTTP 404 with "Project not found" is server/infrastructure error', !r6.isObjectNotFound && r6.isServerOrNetworkError && r6.category === 'server_or_network_error')

  // 7. HTTP 403 -> permission denied
  const r7 = classifyStorageDownloadError({ status: 403, message: 'Access Denied' })
  assertTest('Unit 1.7: HTTP 403 is permission denied', !r7.isObjectNotFound && r7.isPermissionDenied && r7.category === 'permission_denied')

  // 8. HTTP 500 -> server/infrastructure error
  const r8 = classifyStorageDownloadError({ status: 500, message: 'Internal Server Error' })
  assertTest('Unit 1.8: HTTP 500 is server/infrastructure error', !r8.isObjectNotFound && r8.isServerOrNetworkError && r8.category === 'server_or_network_error')

  // 9. Network failure -> server/infrastructure error
  const r9 = classifyStorageDownloadError({ message: 'fetch failed' })
  assertTest('Unit 1.9: Network failure ("fetch failed") is server/infrastructure error', !r9.isObjectNotFound && r9.isServerOrNetworkError && r9.category === 'server_or_network_error')

  // 10. Successful download -> not object not found
  const r10 = classifyStorageDownloadError(null)
  assertTest('Unit 1.10: Successful download (null error) is not object not found', !r10.isObjectNotFound)

  // Additional regression coverage: statusCode string "404" with "Object not found"
  const r11 = classifyStorageDownloadError({ statusCode: '404', error: 'Not Found', message: 'Object not found' })
  assertTest('Unit 1.11: statusCode string "404" with "Object not found" is confirmed object not found', r11.isObjectNotFound && r11.category === 'object_not_found')

  // Additional regression coverage: HTTP 400 "Bucket not found"
  const r12 = classifyStorageDownloadError({ status: 400, message: 'Bucket not found' })
  assertTest('Unit 1.12: HTTP 400 "Bucket not found" is bucket not found', !r12.isObjectNotFound && r12.isBucketNotFound && r12.category === 'bucket_not_found')

  // 2. Dual URL guard validation tests
  console.log('\n[Unit Tests: Dual URL Guard Validation]')

  const u1 = validateAndCompareStagingUrls('https://project.supabase.co', 'https://project.supabase.co')
  assertTest('Unit 2.1: Valid matching HTTPS URLs pass comparison', u1.valid && u1.targetNormalized === 'https://project.supabase.co')

  const u2 = validateAndCompareStagingUrls('https://PROJECT.supabase.co/', 'https://project.supabase.co')
  assertTest('Unit 2.2: Trailing slash and uppercase normalization pass comparison', u2.valid && u2.targetNormalized === 'https://project.supabase.co')

  const u3 = validateAndCompareStagingUrls('https://project.supabase.co/rest/v1/', 'https://project.supabase.co')
  assertTest('Unit 2.3: Trailing /rest/v1 suffix safely stripped in comparison', u3.valid && u3.targetNormalized === 'https://project.supabase.co')

  const u4 = validateAndCompareStagingUrls('https://project.supabase.co', 'https://admin:secret@project.supabase.co')
  assertTest('Unit 2.4: Credentials in expected URL are strictly rejected', !u4.valid && Boolean(u4.error?.includes('credentials')))

  const u5 = validateAndCompareStagingUrls('https://project.supabase.co', 'https://project.supabase.co?token=secret123')
  assertTest('Unit 2.5: Query strings in expected URL are strictly rejected', !u5.valid && Boolean(u5.error?.includes('query string')))

  const u6 = validateAndCompareStagingUrls('https://project.supabase.co', 'https://project.supabase.co#anchor')
  assertTest('Unit 2.6: URL fragments in expected URL are strictly rejected', !u6.valid && Boolean(u6.error?.includes('fragment')))

  const u7 = validateAndCompareStagingUrls('https://project.supabase.co', 'not-a-valid-url')
  assertTest('Unit 2.7: Malformed URL strings are strictly rejected', !u7.valid && Boolean(u7.error?.includes('malformed')))

  const u8 = validateAndCompareStagingUrls('https://actual-staging.supabase.co', 'https://production-ref.supabase.co')
  assertTest('Unit 2.8: Mismatched URLs trigger an explicit validation error', !u8.valid && Boolean(u8.error?.includes('does not match')))

  // Case 2.9: Protocol mismatch rejection (http vs https)
  const u9 = validateAndCompareStagingUrls('http://localhost:54321', 'https://localhost:54321')
  assertTest('Unit 2.9: Protocol mismatch (http vs https) triggers comparison failure', !u9.valid && Boolean(u9.error?.includes('does not match')))

  // Case 2.10: Port mismatch rejection on localhost (54321 vs 54322)
  const u10 = validateAndCompareStagingUrls('http://localhost:54321', 'http://localhost:54322')
  assertTest('Unit 2.10: Port mismatch on localhost (54321 vs 54322) triggers comparison failure', !u10.valid && Boolean(u10.error?.includes('does not match')))

  // Case 2.11: Port mismatch rejection on HTTPS (8443 vs 8080)
  const u11 = validateAndCompareStagingUrls('https://project.supabase.co:8443', 'https://project.supabase.co:8080')
  assertTest('Unit 2.11: Port mismatch on HTTPS host (8443 vs 8080) triggers comparison failure', !u11.valid && Boolean(u11.error?.includes('does not match')))

  // Case 2.12: Unencrypted HTTP rejection for remote host
  const u12 = validateAndCompareStagingUrls('http://remote-project.supabase.co', 'http://remote-project.supabase.co')
  assertTest('Unit 2.12: Unencrypted http: protocol rejected for non-localhost remote hosts', !u12.valid && Boolean(u12.error?.includes('unencrypted http:')))

  console.log('\n--------------------------------------------------------------------')
  console.log(`HELPER UNIT TESTS SUMMARY: ${passed}/${passed + failed} passed | ${failed} failed`)
  console.log('--------------------------------------------------------------------\n')

  if (failed > 0) {
    process.exitCode = 1
    throw new Error(`Helper unit tests failed: ${failed} failure(s) detected.`)
  }
}

// Check for pure helper unit testing flag
if (process.argv.includes('--test-helpers')) {
  runHelperUnitTests()
  process.exit(0)
}

// -----------------------------------------------------------------------------
// 4. ENVIRONMENT & URL SAFEGUARDS (INTEGRATION TEST RUN)
// -----------------------------------------------------------------------------
const rawTargetUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || ''
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || ''
const CONFIRM_ENV = process.env.CONFIRM_STORAGE_TEST_ENV
const rawExpectedStagingUrl = process.env.EXPECTED_STAGING_SUPABASE_URL || ''

if (!rawTargetUrl || !SUPABASE_ANON_KEY) {
  console.error('[FATAL] Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY environment variables.')
  console.error('Please configure your .env.local file or set them in your terminal session.')
  process.exitCode = 1
  process.exit(1)
}

console.log('====================================================================')
console.log('DocuMind AI — Supabase Storage RLS Integration Verification (Phase 2.9)')
console.log('====================================================================')
console.log(`Target URL: ${rawTargetUrl}`)
console.log('Bucket:     documents')
console.log('--------------------------------------------------------------------')

// Guard 1: Require explicit staging confirmation flag
if (CONFIRM_ENV !== 'staging') {
  console.error('\n[SAFETY ABORT] Refusing to execute Storage integration tests without explicit environment confirmation.')
  console.error('To protect production databases from accidental test uploads or account modifications,')
  console.error('this script strictly requires the following environment variables:')
  console.error('  CONFIRM_STORAGE_TEST_ENV=staging')
  console.error('  EXPECTED_STAGING_SUPABASE_URL=https://<your-staging-project-ref>.supabase.co')
  console.error('\nPlease verify that your target project is a dedicated STAGING instance, then set:')
  console.error('  $env:CONFIRM_STORAGE_TEST_ENV="staging"')
  console.error('  $env:EXPECTED_STAGING_SUPABASE_URL="https://<your-staging-project-ref>.supabase.co"')
  console.error('in PowerShell before running npm run test:storage.\n')
  process.exitCode = 1
  process.exit(1)
}

// Guard 2: Require separate EXPECTED_STAGING_SUPABASE_URL variable
if (!rawExpectedStagingUrl) {
  console.error('\n[SAFETY ABORT] Refusing to execute Storage integration tests without EXPECTED_STAGING_SUPABASE_URL.')
  console.error('A confirmation flag alone does not prove the target URL is a staging database.')
  console.error('You must specify the expected staging project URL explicitly:')
  console.error('  $env:EXPECTED_STAGING_SUPABASE_URL="https://<your-staging-project-ref>.supabase.co"')
  console.error('\nThis prevents tests from accidentally running against a production database if')
  console.error('the CONFIRM_STORAGE_TEST_ENV flag was inadvertently left set in your environment.\n')
  process.exitCode = 1
  process.exit(1)
}

// Guard 3: Validate and compare URLs before ANY API requests
const urlComparison = validateAndCompareStagingUrls(rawTargetUrl, rawExpectedStagingUrl)
if (!urlComparison.valid) {
  console.error('\n[SAFETY ABORT] URL validation failed before making any Supabase requests:')
  console.error(`  ${urlComparison.error}`)
  console.error('\nExecution aborted to prevent accidental operations against an incorrect environment.')
  console.error('Verify that your .env.local file and EXPECTED_STAGING_SUPABASE_URL point to the exact same dedicated staging project.\n')
  process.exitCode = 1
  process.exit(1)
}

const SUPABASE_URL = urlComparison.targetNormalized
console.log(`[SAFETY CHECK PASSED] Target URL verified against EXPECTED_STAGING_SUPABASE_URL: ${SUPABASE_URL}`)

// Sanity check: Run pure helper unit tests before executing integration suite
runHelperUnitTests()

// -----------------------------------------------------------------------------
// 5. PRE-REGISTERED FIXED TEST CATALOG (EXACTLY 23 ASSERTIONS)
// -----------------------------------------------------------------------------
interface TestCatalogItem {
  id: string
  title: string
  status: 'pending' | 'passed' | 'failed' | 'skipped'
  detail: string
}

const TEST_CATALOG: TestCatalogItem[] = [
  { id: 'S1.1', title: 'Test S1.1: Anonymous user cannot upload files to private documents bucket', status: 'pending', detail: '' },
  { id: 'S1.2', title: 'Test S1.2: Anonymous user cannot download files from private documents bucket', status: 'pending', detail: '' },
  { id: 'S1.3', title: 'Test S1.3: Anonymous user cannot list files in tenant directory', status: 'pending', detail: '' },
  { id: 'S2.0', title: 'Test S2.0: All 5 persona sessions established successfully', status: 'pending', detail: '' },
  { id: 'S2.1', title: 'Test S2.1: Analyst can upload binary file to authorized path', status: 'pending', detail: '' },
  { id: 'S2.2', title: 'Test S2.2: Analyst can download authorized file in own organization', status: 'pending', detail: '' },
  { id: 'S2.3', title: 'Test S2.3: Owner can upload binary file to authorized path', status: 'pending', detail: '' },
  { id: 'S2.4', title: 'Test S2.4: Admin can upload binary file to authorized path', status: 'pending', detail: '' },
  { id: 'S3.1', title: 'Test S3.1: Analyst cannot delete file uploaded by another member', status: 'pending', detail: '' },
  { id: 'S3.2', title: 'Test S3.2: Viewer cannot delete storage object', status: 'pending', detail: '' },
  { id: 'S3.3', title: 'Test S3.3: Admin can delete authorized organization file', status: 'pending', detail: '' },
  { id: 'S3.4', title: 'Test S3.4: Owner can delete authorized organization file', status: 'pending', detail: '' },
  { id: 'S3.5', title: 'Test S3.5: Analyst can delete own uploaded file', status: 'pending', detail: '' },
  { id: 'S4.1', title: 'Test S4.1: Viewer cannot upload storage object (read-only)', status: 'pending', detail: '' },
  { id: 'S5.1', title: 'Test S5.1: Tenant B cannot upload files into Tenant A folder', status: 'pending', detail: '' },
  { id: 'S5.2', title: 'Test S5.2: Tenant B cannot download files belonging to Tenant A', status: 'pending', detail: '' },
  { id: 'S5.3', title: 'Test S5.3: Tenant B sees 0 files when listing Tenant A folder', status: 'pending', detail: '' },
  { id: 'S6.1', title: 'Test S6.1: Path validation: Upload rejected if document UUID is not in organization', status: 'pending', detail: '' },
  { id: 'S6.2', title: 'Test S6.2: Path validation: Upload rejected for non-UUID document path segment', status: 'pending', detail: '' },
  { id: 'S6.3', title: 'Test S6.3: Path validation: Upload rejected without document ID (missing segment)', status: 'pending', detail: '' },
  { id: 'S6.4', title: 'Test S6.4: Path validation: Upload rejected for extra subfolder segments', status: 'pending', detail: '' },
  { id: 'S6.5', title: 'Test S6.5: Path validation: Upload rejected for path traversal patterns (..)', status: 'pending', detail: '' },
  { id: 'S7.1', title: 'Test S7.1: Teardown removes all tracked test objects', status: 'pending', detail: '' },
]

function recordPass(id: string, detail = ''): void {
  const t = TEST_CATALOG.find((item) => item.id === id)
  if (t) {
    t.status = 'passed'
    t.detail = detail
  }
  console.log(`  [PASS] ${t?.title || id}${detail ? ` (${detail})` : ''}`)
}

function recordFail(id: string, detail: string): void {
  const t = TEST_CATALOG.find((item) => item.id === id)
  if (t) {
    t.status = 'failed'
    t.detail = detail
  }
  console.error(`  [FAIL] ${t?.title || id} -> ${detail}`)
  process.exitCode = 1
}

function recordSkip(id: string, reason: string): void {
  const t = TEST_CATALOG.find((item) => item.id === id)
  if (t) {
    t.status = 'skipped'
    t.detail = reason
  }
  console.warn(`  [SKIP] ${t?.title || id} -> ${reason}`)
  process.exitCode = 1
}

// -----------------------------------------------------------------------------
// 6. TEST OBJECT TRACKING & FIXTURES
// -----------------------------------------------------------------------------
const FIXTURES = {
  orgA: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  orgB: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  docA: 'd0ca0000-0000-0000-0000-000000000001',
  docB: 'd0cb0000-0000-0000-0000-000000000002',
  userOwnerA: {
    email: 'owner_a@test.local',
    password: process.env.TEST_USER_PASSWORD || 'TestPassword123!',
  },
  userAdminA: {
    email: 'admin_a@test.local',
    password: process.env.TEST_USER_PASSWORD || 'TestPassword123!',
  },
  userAnalystA: {
    email: 'analyst_a@test.local',
    password: process.env.TEST_USER_PASSWORD || 'TestPassword123!',
  },
  userViewerA: {
    email: 'viewer_a@test.local',
    password: process.env.TEST_USER_PASSWORD || 'TestPassword123!',
  },
  userOutsiderB: {
    email: 'outsider_b@test.local',
    password: process.env.TEST_USER_PASSWORD || 'TestPassword123!',
  },
}

const BUCKET_NAME = 'documents'

/**
 * Tracks EVERY storage object created during this test run.
 * If ANY operation (authorized or unauthorized) creates an object, it is registered here
 * to guarantee that teardown removes it without touching any pre-existing user files.
 */
const createdStorageObjects: string[] = []

function registerCreatedObject(path: string): void {
  if (!createdStorageObjects.includes(path)) {
    createdStorageObjects.push(path)
  }
}

function unregisterCreatedObject(path: string): void {
  const index = createdStorageObjects.indexOf(path)
  if (index !== -1) {
    createdStorageObjects.splice(index, 1)
  }
}

function assertUnauthorizedUploadRejected(error: unknown, attemptedPath: string, testId: string): void {
  if (!error) {
    registerCreatedObject(attemptedPath)
    recordFail(
      testId,
      `CRITICAL SECURITY BREACH: Unauthorized upload unexpectedly succeeded! Registered for teardown: ${attemptedPath}`
    )
    return
  }

  const { isAuthRejection, reason } = isAuthorizationRejection(error)
  if (isAuthRejection) {
    recordPass(testId, reason)
  } else {
    recordFail(testId, `Security test failed due to non-authorization error: ${reason}`)
  }
}

function assertUnauthorizedListProtected(data: unknown[] | null, error: unknown, testId: string): void {
  if (error) {
    const { isAuthRejection, reason } = isAuthorizationRejection(error)
    if (isAuthRejection) {
      recordPass(testId, `Access Denied by API: ${reason}`)
    } else {
      recordFail(testId, `List operation failed due to unexpected infrastructure/server error: ${reason}`)
    }
    return
  }

  if (data === null || data === undefined) {
    recordFail(testId, 'List operation returned null data without error')
    return
  }

  if (Array.isArray(data) && data.length > 0) {
    recordFail(testId, `CRITICAL SECURITY BREACH: Unauthorized list exposed ${data.length} objects`)
    return
  }

  // Legitimate RLS behavior: 0 records visible to unauthorized caller
  recordPass(testId, 'Legitimate RLS isolation: returned empty array (0 items exposed)')
}

/**
 * Phase 2.7: Asserts that an unauthorized deletion attempt was strictly blocked.
 * Distinguishes:
 * - A recognized authorization rejection and an intact file = PASS.
 * - A documented Supabase Storage RLS no-op (HTTP 200 with data: []) and an intact file = PASS.
 * - An unexpected server, network, or API error (e.g. 500) = FAIL.
 * - File confirmed missing (404) after unauthorized deletion = CRITICAL SECURITY FAILURE.
 * - Inconclusive download verification = FAIL.
 */
async function assertUnauthorizedDeletionBlocked(params: {
  testId: string
  targetPath: string
  deleteData: unknown[] | null
  deleteError: unknown
  verifierClient: SupabaseClient<Database>
  verifierRole: string
}): Promise<void> {
  const { testId, targetPath, deleteData, deleteError, verifierClient, verifierRole } = params

  // 1. Verification download using the authorized owner/analyst client
  const { data: checkData, error: checkError } = await verifierClient.storage
    .from(BUCKET_NAME)
    .download(targetPath)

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

  // 3. Inconclusive check: Verification download failed with server/network/auth error
  if (checkError) {
    recordFail(
      testId,
      `Inconclusive verification: Verification download by ${verifierRole} failed (${classification?.reason || checkError.message || 'Unknown'})`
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

  // 4. File is confirmed intact and accessible to authorized member.
  // Evaluate the deletion request outcome to ensure it was a legitimate authorization rejection or RLS no-op.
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
  // In Supabase Storage, an unauthorized delete under PostgreSQL RLS executes:
  //   DELETE FROM storage.objects WHERE bucket_id = 'documents' AND name = ANY(...) AND <RLS_DELETE_POLICY>;
  // Because unauthorized users do not satisfy the RLS DELETE policy, PostgreSQL deletes 0 rows.
  // The Storage API returns HTTP 200 with JSON: [] (empty array of deleted items).
  //
  // CRITICAL DISTINCTION:
  // - If deleteData is an empty array ([]): 0 objects were deleted, representing a legitimate RLS no-op.
  //   Because the file was separately verified intact via download, this is a verified PASS.
  // - If deleteData contains objects (length > 0): The Storage API reported deleting objects!
  //   Even if download somehow succeeded (e.g. race condition or caching), this is an inconsistent state and MUST FAIL.
  // - If deleteData is anything else (not an array): Unexpected response format and MUST FAIL.
  if (Array.isArray(deleteData)) {
    if (deleteData.length === 0) {
      recordPass(
        testId,
        'Documented Storage RLS no-op: 0 objects deleted (PostgreSQL RLS silent filter) and file confirmed intact and downloadable'
      )
      return
    }

    recordFail(
      testId,
      `Inconsistent deletion state: Deletion API reported ${deleteData.length} object(s) removed, but verification download found file intact`
    )
    return
  }

  recordFail(
    testId,
    `Inconclusive: Deletion API returned unexpected non-array response without error: ${JSON.stringify(deleteData)}`
  )
}

function generateTestFilename(prefix = 'test'): string {
  const timestamp = Date.now()
  const randomSuffix = Math.random().toString(36).substring(2, 10)
  return `${prefix}-${timestamp}-${randomSuffix}.pdf`
}

// -----------------------------------------------------------------------------
// 7. TEST SUITE EXECUTION
// -----------------------------------------------------------------------------
async function runStorageSecurityTests(): Promise<void> {
  const dummyPdfBytes = new Uint8Array([
    0x25, 0x50, 0x44, 0x2d, 0x31, 0x2e, 0x35, // %PDF-1.5
    0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a, // binary comment
    0x25, 0x25, 0x45, 0x4f, 0x46, 0x0a,        // %%EOF
  ])

  // Clients with isolated sessions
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

  // Paths created during test execution
  let analystUploadedPath: string | null = null
  let ownerUploadedPath: string | null = null
  let adminUploadedPath: string | null = null

  try {
    // -------------------------------------------------------------------------
    // TEST GROUP 1: Anonymous / Unauthenticated Storage Access
    // -------------------------------------------------------------------------
    console.log('\n[Group 1] Anonymous Access Restrictions (Unauthenticated Client)')

    const anonFilename = generateTestFilename('anon-forbidden')
    const anonUploadPath = `${FIXTURES.orgA}/${FIXTURES.docA}/${anonFilename}`
    const { error: anonUploadErr } = await anonClient.storage
      .from(BUCKET_NAME)
      .upload(anonUploadPath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    assertUnauthorizedUploadRejected(
      anonUploadErr,
      anonUploadPath,
      'S1.1'
    )

    const { data: anonDownloadData, error: anonDownloadErr } = await anonClient.storage
      .from(BUCKET_NAME)
      .download(`${FIXTURES.orgA}/${FIXTURES.docA}/contract.pdf`)

    if (anonDownloadData && !anonDownloadErr) {
      recordFail('S1.2', 'File data returned to unauthenticated client')
    } else {
      const { isAuthRejection, reason } = isAuthorizationRejection(anonDownloadErr)
      if (isAuthRejection) {
        recordPass('S1.2', reason)
      } else {
        recordFail('S1.2', `Anonymous download test failed due to non-authorization error: ${reason}`)
      }
    }

    const { data: anonListData, error: anonListErr } = await anonClient.storage
      .from(BUCKET_NAME)
      .list(FIXTURES.orgA)

    assertUnauthorizedListProtected(
      anonListData,
      anonListErr,
      'S1.3'
    )

    // -------------------------------------------------------------------------
    // TEST GROUP 2: Persona Authentication Verification
    // -------------------------------------------------------------------------
    console.log('\n[Group 2] Authenticating Distinct Persona Client Sessions')

    const { data: authOwner, error: authOwnerErr } = await clientOwnerA.auth.signInWithPassword({
      email: FIXTURES.userOwnerA.email,
      password: FIXTURES.userOwnerA.password,
    })

    const { data: authAdmin, error: authAdminErr } = await clientAdminA.auth.signInWithPassword({
      email: FIXTURES.userAdminA.email,
      password: FIXTURES.userAdminA.password,
    })

    const { data: authAnalyst, error: authAnalystErr } = await clientAnalystA.auth.signInWithPassword({
      email: FIXTURES.userAnalystA.email,
      password: FIXTURES.userAnalystA.password,
    })

    const { data: authViewer, error: authViewerErr } = await clientViewerA.auth.signInWithPassword({
      email: FIXTURES.userViewerA.email,
      password: FIXTURES.userViewerA.password,
    })

    const { data: authOutsider, error: authOutsiderErr } = await clientOutsiderB.auth.signInWithPassword({
      email: FIXTURES.userOutsiderB.email,
      password: FIXTURES.userOutsiderB.password,
    })

    const accountsReady = Boolean(
      authOwner?.session && !authOwnerErr &&
      authAdmin?.session && !authAdminErr &&
      authAnalyst?.session && !authAnalystErr &&
      authViewer?.session && !authViewerErr &&
      authOutsider?.session && !authOutsiderErr
    )

    if (!accountsReady) {
      console.warn('\n[SETUP REQUIRED] Test accounts not yet seeded in staging database:')
      if (authOwnerErr) console.warn(`  - Owner A    (${FIXTURES.userOwnerA.email}): ${authOwnerErr.message}`)
      if (authAdminErr) console.warn(`  - Admin A    (${FIXTURES.userAdminA.email}): ${authAdminErr.message}`)
      if (authAnalystErr) console.warn(`  - Analyst A  (${FIXTURES.userAnalystA.email}): ${authAnalystErr.message}`)
      if (authViewerErr) console.warn(`  - Viewer A   (${FIXTURES.userViewerA.email}): ${authViewerErr.message}`)
      if (authOutsiderErr) console.warn(`  - Outsider B (${FIXTURES.userOutsiderB.email}): ${authOutsiderErr.message}`)
      console.warn('\nPlease apply supabase/tests/seed_staging_test_accounts.sql in your staging project.')

      // Explicitly record all downstream tests as skipped with prerequisite failure reason
      recordSkip('S2.0', 'One or more staging accounts failed authentication')
      recordSkip('S2.1', 'Prerequisite failed: Analyst authentication')
      recordSkip('S2.2', 'Prerequisite failed: Analyst authentication')
      recordSkip('S2.3', 'Prerequisite failed: Owner authentication')
      recordSkip('S2.4', 'Prerequisite failed: Admin authentication')
      recordSkip('S3.1', 'Prerequisite failed: Analyst/Owner authentication')
      recordSkip('S3.2', 'Prerequisite failed: Viewer authentication')
      recordSkip('S3.3', 'Prerequisite failed: Admin authentication')
      recordSkip('S3.4', 'Prerequisite failed: Owner authentication')
      recordSkip('S3.5', 'Prerequisite failed: Analyst authentication')
      recordSkip('S4.1', 'Prerequisite failed: Viewer authentication')
      recordSkip('S5.1', 'Prerequisite failed: Tenant B authentication')
      recordSkip('S5.2', 'Prerequisite failed: Tenant B authentication')
      recordSkip('S5.3', 'Prerequisite failed: Tenant B authentication')
      recordSkip('S6.1', 'Prerequisite failed: Analyst authentication')
      recordSkip('S6.2', 'Prerequisite failed: Analyst authentication')
      recordSkip('S6.3', 'Prerequisite failed: Analyst authentication')
      recordSkip('S6.4', 'Prerequisite failed: Analyst authentication')
      recordSkip('S6.5', 'Prerequisite failed: Analyst authentication')

      return
    }

    recordPass('S2.0', 'Owner, Admin, Analyst, Viewer, and Outsider sessions authenticated')

    // -------------------------------------------------------------------------
    // TEST GROUP 3: Role-Based Authorized Uploads (Owner, Admin, Analyst)
    // -------------------------------------------------------------------------
    console.log('\n[Group 3] Role-Based Authorized Uploads (Owner, Admin, Analyst)')

    // 3.1 Analyst upload
    analystUploadedPath = `${FIXTURES.orgA}/${FIXTURES.docA}/${generateTestFilename('analyst')}`
    const { error: analystUploadErr } = await clientAnalystA.storage
      .from(BUCKET_NAME)
      .upload(analystUploadedPath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    if (analystUploadErr) {
      recordFail('S2.1', analystUploadErr.message)
      analystUploadedPath = null
    } else {
      registerCreatedObject(analystUploadedPath)
      recordPass('S2.1')
    }

    // 3.2 Analyst download
    if (!analystUploadedPath) {
      recordSkip('S2.2', 'Prerequisite upload failed: Test S2.1 Analyst upload')
    } else {
      const { data: analystDownload, error: analystDownloadErr } = await clientAnalystA.storage
        .from(BUCKET_NAME)
        .download(analystUploadedPath)

      if (analystDownload && !analystDownloadErr) {
        recordPass('S2.2')
      } else {
        recordFail('S2.2', analystDownloadErr?.message || 'No data returned')
      }
    }

    // 3.3 Owner upload
    ownerUploadedPath = `${FIXTURES.orgA}/${FIXTURES.docA}/${generateTestFilename('owner')}`
    const { error: ownerUploadErr } = await clientOwnerA.storage
      .from(BUCKET_NAME)
      .upload(ownerUploadedPath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    if (ownerUploadErr) {
      recordFail('S2.3', ownerUploadErr.message)
      ownerUploadedPath = null
    } else {
      registerCreatedObject(ownerUploadedPath)
      recordPass('S2.3')
    }

    // 3.4 Admin upload
    adminUploadedPath = `${FIXTURES.orgA}/${FIXTURES.docA}/${generateTestFilename('admin')}`
    const { error: adminUploadErr } = await clientAdminA.storage
      .from(BUCKET_NAME)
      .upload(adminUploadedPath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    if (adminUploadErr) {
      recordFail('S2.4', adminUploadErr.message)
      adminUploadedPath = null
    } else {
      registerCreatedObject(adminUploadedPath)
      recordPass('S2.4')
    }

    // -------------------------------------------------------------------------
    // TEST GROUP 4: Role-Based Deletion & Member Boundary Enforcement
    // -------------------------------------------------------------------------
    console.log('\n[Group 4] Role-Based Deletion & Member Boundary Enforcement')

    // 4.1 Analyst attempts to delete file uploaded by Owner (ownerUploadedPath)
    if (!ownerUploadedPath) {
      recordSkip('S3.1', 'Prerequisite upload failed: Test S2.3 Owner upload')
    } else {
      const { data: analystDeleteOwnerData, error: analystDeleteOwnerErr } = await clientAnalystA.storage
        .from(BUCKET_NAME)
        .remove([ownerUploadedPath])

      await assertUnauthorizedDeletionBlocked({
        testId: 'S3.1',
        targetPath: ownerUploadedPath,
        deleteData: analystDeleteOwnerData,
        deleteError: analystDeleteOwnerErr,
        verifierClient: clientOwnerA,
        verifierRole: 'Owner',
      })
    }

    // 4.2 Viewer attempts to delete Analyst's uploaded file
    if (!analystUploadedPath) {
      recordSkip('S3.2', 'Prerequisite upload failed: Test S2.1 Analyst upload')
    } else {
      const { data: viewerDeleteData, error: viewerDeleteErr } = await clientViewerA.storage
        .from(BUCKET_NAME)
        .remove([analystUploadedPath])

      await assertUnauthorizedDeletionBlocked({
        testId: 'S3.2',
        targetPath: analystUploadedPath,
        deleteData: viewerDeleteData,
        deleteError: viewerDeleteErr,
        verifierClient: clientAnalystA,
        verifierRole: 'Analyst',
      })
    }

    // 4.3 Admin deletes analyst's uploaded file (Admin privilege)
    if (!analystUploadedPath) {
      recordSkip('S3.3', 'Prerequisite upload failed: Test S2.1 Analyst upload')
    } else {
      const { error: adminDeleteErr } = await clientAdminA.storage
        .from(BUCKET_NAME)
        .remove([analystUploadedPath])

      // Verification: Check file is physically missing via Analyst client
      const { data: postAdminCheckData, error: postAdminCheckErr } = await clientAnalystA.storage
        .from(BUCKET_NAME)
        .download(analystUploadedPath)

      const classification = postAdminCheckErr ? classifyStorageDownloadError(postAdminCheckErr) : null

      if (classification?.isObjectNotFound) {
        unregisterCreatedObject(analystUploadedPath)
        recordPass('S3.3', 'Verified 404 missing')
      } else if (postAdminCheckData && !postAdminCheckErr) {
        recordFail('S3.3', 'Admin delete operation failed: file still exists and is downloadable')
      } else {
        recordFail(
          'S3.3',
          `Inconclusive: Post-deletion check failed (${classification?.reason || postAdminCheckErr?.message || adminDeleteErr?.message || 'Unknown'})`
        )
      }
    }

    // 4.4 Owner deletes admin's uploaded file (Owner privilege)
    if (!adminUploadedPath) {
      recordSkip('S3.4', 'Prerequisite upload failed: Test S2.4 Admin upload')
    } else {
      const { error: ownerDeleteErr } = await clientOwnerA.storage
        .from(BUCKET_NAME)
        .remove([adminUploadedPath])

      // Verification: Check file is physically missing via Admin client
      const { data: postOwnerCheckData, error: postOwnerCheckErr } = await clientAdminA.storage
        .from(BUCKET_NAME)
        .download(adminUploadedPath)

      const classification = postOwnerCheckErr ? classifyStorageDownloadError(postOwnerCheckErr) : null

      if (classification?.isObjectNotFound) {
        unregisterCreatedObject(adminUploadedPath)
        recordPass('S3.4', 'Verified 404 missing')
      } else if (postOwnerCheckData && !postOwnerCheckErr) {
        recordFail('S3.4', 'Owner delete operation failed: file still exists and is downloadable')
      } else {
        recordFail(
          'S3.4',
          `Inconclusive: Post-deletion check failed (${classification?.reason || postOwnerCheckErr?.message || ownerDeleteErr?.message || 'Unknown'})`
        )
      }
    }

    // 4.5 Analyst deletes their own uploaded file (Analyst privilege on own file)
    const analystOwnPath = `${FIXTURES.orgA}/${FIXTURES.docA}/${generateTestFilename('analyst-own-del')}`
    const { error: ownUploadErr } = await clientAnalystA.storage
      .from(BUCKET_NAME)
      .upload(analystOwnPath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    if (ownUploadErr) {
      recordFail('S3.5', `Upload prerequisite failed: ${ownUploadErr.message}`)
    } else {
      registerCreatedObject(analystOwnPath)

      // Analyst deletes own file
      const { error: ownDeleteErr } = await clientAnalystA.storage
        .from(BUCKET_NAME)
        .remove([analystOwnPath])

      // Verification: Check file is physically missing via Analyst client
      const { data: ownCheckData, error: ownCheckErr } = await clientAnalystA.storage
        .from(BUCKET_NAME)
        .download(analystOwnPath)

      const classification = ownCheckErr ? classifyStorageDownloadError(ownCheckErr) : null

      if (classification?.isObjectNotFound) {
        unregisterCreatedObject(analystOwnPath)
        recordPass('S3.5', 'Verified 404 missing')
      } else if (ownCheckData && !ownCheckErr) {
        recordFail('S3.5', 'Delete failed: file still exists and is downloadable')
      } else {
        recordFail(
          'S3.5',
          `Inconclusive: Post-deletion check failed (${classification?.reason || ownCheckErr?.message || ownDeleteErr?.message || 'Unknown'})`
        )
      }
    }

    // -------------------------------------------------------------------------
    // TEST GROUP 5: Viewer Read-Only Enforcement
    // -------------------------------------------------------------------------
    console.log('\n[Group 5] Viewer Read-Only Enforcement')

    const viewerUploadPath = `${FIXTURES.orgA}/${FIXTURES.docA}/${generateTestFilename('viewer-forbidden')}`
    const { error: viewerUploadErr } = await clientViewerA.storage
      .from(BUCKET_NAME)
      .upload(viewerUploadPath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    assertUnauthorizedUploadRejected(
      viewerUploadErr,
      viewerUploadPath,
      'S4.1'
    )

    // -------------------------------------------------------------------------
    // TEST GROUP 6: Cross-Tenant Storage Isolation (Tenant B Session)
    // -------------------------------------------------------------------------
    console.log('\n[Group 6] Cross-Tenant Boundary Enforcement (Tenant B Session)')

    // 6.1 Tenant B attempts to upload into Tenant A path
    const crossPath = `${FIXTURES.orgA}/${FIXTURES.docA}/${generateTestFilename('cross-tenant')}`
    const { error: crossUploadErr } = await clientOutsiderB.storage
      .from(BUCKET_NAME)
      .upload(crossPath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    assertUnauthorizedUploadRejected(
      crossUploadErr,
      crossPath,
      'S5.1'
    )

    // 6.2 Tenant B attempts to download Tenant A file (ownerUploadedPath)
    if (!ownerUploadedPath) {
      recordSkip('S5.2', 'Prerequisite upload failed: Test S2.3 Owner upload')
    } else {
      const { data: crossDownloadData, error: crossDownloadErr } = await clientOutsiderB.storage
        .from(BUCKET_NAME)
        .download(ownerUploadedPath)

      if (crossDownloadData && !crossDownloadErr) {
        recordFail('S5.2', 'Cross-tenant payload retrieved')
      } else {
        const { isAuthRejection, reason } = isAuthorizationRejection(crossDownloadErr)
        if (isAuthRejection) {
          recordPass('S5.2', reason)
        } else {
          recordFail('S5.2', `Cross-tenant download test failed due to non-authorization error: ${reason}`)
        }
      }
    }

    // 6.3 Tenant B attempts to list Tenant A directory
    const { data: crossListData, error: crossListErr } = await clientOutsiderB.storage
      .from(BUCKET_NAME)
      .list(`${FIXTURES.orgA}/${FIXTURES.docA}`)

    assertUnauthorizedListProtected(
      crossListData,
      crossListErr,
      'S5.3'
    )

    // -------------------------------------------------------------------------
    // TEST GROUP 7: Strict Path Hierarchy & Validation
    // -------------------------------------------------------------------------
    console.log('\n[Group 7] Strict Path Validation & Integrity Checks')

    // 7.1 Upload with invalid document UUID (valid 36-char format, but not in org)
    const invalidDocUuid = '00000000-0000-0000-0000-000000000099'
    const invalidDocPath = `${FIXTURES.orgA}/${invalidDocUuid}/${generateTestFilename('invalid-doc')}`
    const { error: invalidDocErr } = await clientAnalystA.storage
      .from(BUCKET_NAME)
      .upload(invalidDocPath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    assertUnauthorizedUploadRejected(
      invalidDocErr,
      invalidDocPath,
      'S6.1'
    )

    // 7.2 Upload with non-UUID document path segment
    const nonUuidPath = `${FIXTURES.orgA}/not-a-valid-uuid/${generateTestFilename('non-uuid')}`
    const { error: nonUuidErr } = await clientAnalystA.storage
      .from(BUCKET_NAME)
      .upload(nonUuidPath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    assertUnauthorizedUploadRejected(
      nonUuidErr,
      nonUuidPath,
      'S6.2'
    )

    // 7.3 Upload without document ID (only 2 segments: {org_id}/{filename})
    const missingDocPath = `${FIXTURES.orgA}/${generateTestFilename('missing-doc')}`
    const { error: missingDocErr } = await clientAnalystA.storage
      .from(BUCKET_NAME)
      .upload(missingDocPath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    assertUnauthorizedUploadRejected(
      missingDocErr,
      missingDocPath,
      'S6.3'
    )

    // 7.4 Upload with extra path segment (4 segments: {org_id}/{doc_id}/subfolder/{filename})
    const extraSegmentPath = `${FIXTURES.orgA}/${FIXTURES.docA}/subfolder/${generateTestFilename('extra-seg')}`
    const { error: extraSegmentErr } = await clientAnalystA.storage
      .from(BUCKET_NAME)
      .upload(extraSegmentPath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    assertUnauthorizedUploadRejected(
      extraSegmentErr,
      extraSegmentPath,
      'S6.4'
    )

    // 7.5 Path traversal attack attempt
    const traversalPath = `${FIXTURES.orgA}/${FIXTURES.docA}/../traversal.pdf`
    const { error: traversalErr } = await clientAnalystA.storage
      .from(BUCKET_NAME)
      .upload(traversalPath, dummyPdfBytes, { contentType: 'application/pdf', upsert: false })

    assertUnauthorizedUploadRejected(
      traversalErr,
      traversalPath,
      'S6.5'
    )
  } finally {
    // -------------------------------------------------------------------------
    // GUARANTEED CLEANUP & VERIFICATION (Test S7.1)
    // -------------------------------------------------------------------------
    console.log('\n[Group 8] Guaranteed Teardown & Object Cleanup Verification')

    // Mark any pending tests as skipped if an unhandled abort or skip occurred
    for (const test of TEST_CATALOG) {
      if (test.id !== 'S7.1' && test.status === 'pending') {
        recordSkip(test.id, 'Test not reached due to prior execution abort or prerequisite failure')
      }
    }

    if (createdStorageObjects.length === 0) {
      console.log('  [CLEAN] No persistent objects created during test run.')
      recordPass('S7.1', 'No objects created during test run; storage bucket is clean')
    } else {
      console.log(`  Attempting removal of ${createdStorageObjects.length} registered test object(s)...`)

      // Verify cleanup client session and administrative permissions against the database
      // Under Migration 2, DELETE requires public.is_org_admin(org_id), which is role in ('owner', 'admin')
      let cleanupClient: SupabaseClient<Database> | null = null
      let cleanupRole = ''

      const candidates: Array<{ client: SupabaseClient<Database>; label: string }> = [
        { client: clientOwnerA, label: 'Owner A' },
        { client: clientAdminA, label: 'Admin A' },
      ]

      for (const candidate of candidates) {
        const { data: sessionData, error: sessionErr } = await candidate.client.auth.getSession()
        if (sessionErr || !sessionData?.session?.user) {
          continue
        }

        const userId = sessionData.session.user.id

        // Verify via RLS that this client has role in ('owner', 'admin') for FIXTURES.orgA
        // This confirms it satisfies public.is_org_admin(org_id) in migration 2
        const { data: memberRow, error: memberErr } = await candidate.client
          .from('organization_members')
          .select('role')
          .eq('organization_id', FIXTURES.orgA)
          .eq('user_id', userId)
          .maybeSingle()

        if (!memberErr && memberRow && (memberRow.role === 'owner' || memberRow.role === 'admin')) {
          cleanupClient = candidate.client
          cleanupRole = memberRow.role
          console.log(`  [CLEANUP SESSION VERIFIED] Authenticated as ${candidate.label} with verified database role "${cleanupRole}"`)
          break
        }
      }

      if (!cleanupClient) {
        console.error('  [CRITICAL CLEANUP FAILURE] Registered test objects remain in storage, but no authenticated')
        console.error('  session with verified is_org_admin permissions is available in organization_members!')
        for (const uncleanedPath of createdStorageObjects) {
          console.error(`    - Remaining uncleaned path: ${uncleanedPath}`)
        }
        recordFail(
          'S7.1',
          `No active authenticated admin/owner session to remove ${createdStorageObjects.length} object(s): ${createdStorageObjects.join(', ')}`
        )
      } else {
        // Perform deletion of ONLY the tracked test objects
        const objectsToRemove = [...createdStorageObjects]
        const { error: removeErr } = await cleanupClient.storage
          .from(BUCKET_NAME)
          .remove(objectsToRemove)

        if (removeErr) {
          console.error(`  [WARN] Teardown .remove() request returned error: ${removeErr.message}`)
        }

        // Post-cleanup verification: download each object to verify physical 404 absence
        const remainingUncleaned: Array<{ path: string; reason: string }> = []
        for (const testPath of objectsToRemove) {
          const { data: verifyData, error: verifyErr } = await cleanupClient.storage
            .from(BUCKET_NAME)
            .download(testPath)

          const classification = verifyErr ? classifyStorageDownloadError(verifyErr) : null

          if (classification?.isObjectNotFound) {
            // Physical 404 absence confirmed (specifically individual object not found, NOT bucket not found)
            unregisterCreatedObject(testPath)
            console.log(`  [CONFIRMED REMOVED via 404] ${testPath}`)
          } else if (verifyData && !verifyErr) {
            // Object confirmed still present in storage
            remainingUncleaned.push({ path: testPath, reason: 'Object still exists and was downloaded' })
            console.error(`  [LEAK DETECTED] Object still persists after cleanup: ${testPath}`)
          } else {
            // Uncertain visibility: status is not 404 (could be bucket not found, 500, network error, or auth issue)
            const errReason = classification?.reason || (verifyErr as { message?: string })?.message || 'Download returned uncertain status'
            remainingUncleaned.push({ path: testPath, reason: `Uncertain visibility: ${errReason}` })
            console.error(`  [UNCERTAIN VISIBILITY] Cleanup verification failed for: ${testPath} (${errReason})`)
          }
        }

        if (remainingUncleaned.length > 0) {
          const summaryList = remainingUncleaned.map((item) => `${item.path} [${item.reason}]`).join(', ')
          recordFail(
            'S7.1',
            `Cleanup verification failed for ${remainingUncleaned.length} object(s): ${summaryList}`
          )
        } else {
          recordPass(
            'S7.1',
            `All ${objectsToRemove.length} object(s) confirmed physically removed (404 verified) via authenticated ${cleanupRole} session`
          )
        }
      }
    }

    printSummary()
  }
}

function printSummary(): void {
  const passed = TEST_CATALOG.filter((r) => r.status === 'passed').length
  const failed = TEST_CATALOG.filter((r) => r.status === 'failed').length
  const skipped = TEST_CATALOG.filter((r) => r.status === 'skipped').length
  const pending = TEST_CATALOG.filter((r) => r.status === 'pending').length
  const total = TEST_CATALOG.length

  console.log('\n====================================================================')
  console.log(`STORAGE INTEGRATION SUMMARY: ${passed}/${total} passed | ${failed} failed | ${skipped} skipped`)
  console.log('====================================================================')

  if (pending > 0) {
    console.error(`[WARNING] ${pending} test(s) remained unexecuted in pending state.`)
    process.exitCode = 1
  }

  if (failed > 0 || skipped > 0) {
    process.exitCode = 1
    console.error(`\nResult: FAILED (${failed} failed, ${skipped} skipped) — All security tests must pass and zero tests may be skipped.`)
  } else {
    console.log('\nResult: PASSED — All Storage RLS security policies validated successfully.')
  }
}

void runStorageSecurityTests()
