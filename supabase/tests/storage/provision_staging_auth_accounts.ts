/**
 * DocuMind AI — Staging Test Account Auth Provisioning Script
 * File: supabase/tests/storage/provision_staging_auth_accounts.ts
 *
 * Description:
 * Provisions the 5 authenticated test user accounts required for DocuMind AI
 * Storage API deletion integration tests in a STAGING or LOCAL environment
 * using the official Supabase Auth Admin API (`supabase.auth.admin`).
 *
 * SAFETY & LEAST-PRIVILEGE CONTRACT:
 * 1. Admin API Only: Uses `supabase.auth.admin.createUser()` via service-role key.
 *    NEVER executes raw SQL `INSERT` or `UPDATE` statements on `auth.users` or `auth.identities`.
 * 2. Service-Role Key Hygiene:
 *    - Strictly requires `SUPABASE_SERVICE_ROLE_KEY` via local environment variables.
 *    - Rejects execution if `VITE_SUPABASE_SERVICE_ROLE_KEY` is present (preventing frontend leakage).
 *    - Never logs or exposes credentials, tokens, or passwords to console, files, or git.
 * 3. Fail-Closed Collision Detection:
 *    - Checks for existing accounts by both fixed UUID and email address.
 *    - If a UUID is claimed by a different email, or an email exists under a different UUID,
 *      it FAILS CLOSED immediately to prevent account hijacking or fixture corruption.
 *    - If an account already exists with matching UUID and email, it reports idempotent pass
 *      and does NOT overwrite or silently reset user credentials.
 * 4. Staging Isolation Guard:
 *    - Strictly compares `SUPABASE_URL` against `EXPECTED_STAGING_SUPABASE_URL`.
 *    - Requires `CONFIRM_STAGING_PROVISION_ENV=staging`.
 * 5. Offline Unit Testing:
 *    - Supports `--test-helpers` to verify collision logic and URL guards offline without network calls.
 *
 * USAGE (PowerShell on Staging):
 *   $env:CONFIRM_STAGING_PROVISION_ENV = "staging"
 *   $env:SUPABASE_URL = "https://<your-staging-project-ref>.supabase.co"
 *   $env:EXPECTED_STAGING_SUPABASE_URL = "https://<your-staging-project-ref>.supabase.co"
 *   $env:SUPABASE_SERVICE_ROLE_KEY = "<your-staging-service-role-key>"
 *   $env:TEST_USER_PASSWORD = "<your-staging-test-password>"
 *
 *   node --experimental-strip-types supabase/tests/storage/provision_staging_auth_accounts.ts
 *
 * OFFLINE UNIT TEST:
 *   node --experimental-strip-types supabase/tests/storage/provision_staging_auth_accounts.ts --test-helpers
 */

import { createClient, type User } from '@supabase/supabase-js'

// -----------------------------------------------------------------------------
// 1. PERSONA FIXTURE SPECIFICATIONS
// -----------------------------------------------------------------------------
export interface TestPersonaFixture {
  id: string
  email: string
  name: string
  role: string
  orgId: string
  orgRole: string
}

export const TARGET_PERSONAS: TestPersonaFixture[] = [
  {
    id: '11111111-1111-1111-1111-111111111111',
    email: 'owner_a@test.local',
    name: 'Owner Alpha',
    role: 'authenticated',
    orgId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    orgRole: 'owner',
  },
  {
    id: '22222222-2222-2222-2222-222222222222',
    email: 'admin_a@test.local',
    name: 'Admin Alpha',
    role: 'authenticated',
    orgId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    orgRole: 'admin',
  },
  {
    id: '33333333-3333-3333-3333-333333333333',
    email: 'analyst_a@test.local',
    name: 'Analyst Alpha',
    role: 'authenticated',
    orgId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    orgRole: 'analyst',
  },
  {
    id: '44444444-4444-4444-4444-444444444444',
    email: 'viewer_a@test.local',
    name: 'Viewer Alpha',
    role: 'authenticated',
    orgId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    orgRole: 'viewer',
  },
  {
    id: '55555555-5555-5555-5555-555555555555',
    email: 'outsider_b@test.local',
    name: 'Outsider Beta',
    role: 'authenticated',
    orgId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    orgRole: 'owner',
  },
]

// -----------------------------------------------------------------------------
// 2. URL & ENVIRONMENT VALIDATION HELPERS
// -----------------------------------------------------------------------------
export interface EnvValidationResult {
  valid: boolean
  error?: string
  supabaseUrl?: string
  serviceRoleKey?: string
  testPassword?: string
}

export function validateProvisioningEnvironment(env: Record<string, string | undefined>): EnvValidationResult {
  // Check for forbidden Vite prefix on service-role key
  if (env.VITE_SUPABASE_SERVICE_ROLE_KEY) {
    return {
      valid: false,
      error:
        'SECURITY VIOLATION: VITE_SUPABASE_SERVICE_ROLE_KEY is detected in environment. ' +
        'Service-role keys must NEVER use the VITE_ prefix as this embeds secret keys into client frontend builds. ' +
        'Use SUPABASE_SERVICE_ROLE_KEY exclusively.',
    }
  }

  // Check confirmation flag
  const confirmEnv = env.CONFIRM_STAGING_PROVISION_ENV
  if (confirmEnv !== 'staging') {
    return {
      valid: false,
      error:
        'Missing or invalid CONFIRM_STAGING_PROVISION_ENV. Refusing to execute provisioning without ' +
        'explicit confirmation ($env:CONFIRM_STAGING_PROVISION_ENV = "staging").',
    }
  }

  // Check Supabase URL
  const supabaseUrl = env.SUPABASE_URL || env.VITE_SUPABASE_URL
  if (!supabaseUrl || !supabaseUrl.trim()) {
    return { valid: false, error: 'Missing SUPABASE_URL environment variable.' }
  }

  // Check expected staging URL
  const expectedUrl = env.EXPECTED_STAGING_SUPABASE_URL
  if (!expectedUrl || !expectedUrl.trim()) {
    return { valid: false, error: 'Missing EXPECTED_STAGING_SUPABASE_URL environment variable.' }
  }

  // Normalize and compare URLs
  let normalizedTarget: string
  let normalizedExpected: string
  try {
    const pTarget = new URL(supabaseUrl.trim())
    const pExpected = new URL(expectedUrl.trim())
    normalizedTarget = pTarget.origin.toLowerCase()
    normalizedExpected = pExpected.origin.toLowerCase()
  } catch (urlErr) {
    return { valid: false, error: `Malformed URL in environment: ${(urlErr as Error).message}` }
  }

  if (normalizedTarget !== normalizedExpected) {
    return {
      valid: false,
      error: `URL Mismatch: Configured target URL ("${normalizedTarget}") does not match EXPECTED_STAGING_SUPABASE_URL ("${normalizedExpected}"). Aborting.`,
    }
  }

  // Check service role key
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceRoleKey || !serviceRoleKey.trim()) {
    return { valid: false, error: 'Missing SUPABASE_SERVICE_ROLE_KEY environment variable.' }
  }

  // Check test user password
  const testPassword = env.TEST_USER_PASSWORD
  if (!testPassword || testPassword.trim().length < 8) {
    return {
      valid: false,
      error: 'Missing or weak TEST_USER_PASSWORD environment variable (must be at least 8 characters).',
    }
  }

  return {
    valid: true,
    supabaseUrl: normalizedTarget,
    serviceRoleKey: serviceRoleKey.trim(),
    testPassword: testPassword.trim(),
  }
}

// -----------------------------------------------------------------------------
// 3. COLLISION DETECTION & IDEMPOTENT EVALUATION LOGIC
// -----------------------------------------------------------------------------
export type CollisionVerdict =
  | { action: 'create' }
  | { action: 'exists_match'; existingUser: User }
  | { action: 'collision_id_mismatch'; conflictingEmail: string }
  | { action: 'collision_email_mismatch'; conflictingId: string }

export function evaluatePersonaCollision(
  persona: TestPersonaFixture,
  existingUsers: User[]
): CollisionVerdict {
  const normPersonaEmail = persona.email.toLowerCase()
  const userById = existingUsers.find((u) => u.id === persona.id)
  const userByEmail = existingUsers.find((u) => (u.email || '').toLowerCase() === normPersonaEmail)

  // 1. Check if ID is used by a different email
  if (userById && (userById.email || '').toLowerCase() !== normPersonaEmail) {
    return {
      action: 'collision_id_mismatch',
      conflictingEmail: userById.email || 'unknown',
    }
  }

  // 2. Check if email is used by a different ID
  if (userByEmail && userByEmail.id !== persona.id) {
    return {
      action: 'collision_email_mismatch',
      conflictingId: userByEmail.id,
    }
  }

  // 3. Existing account exactly matches required persona fixture (both ID and email)
  if (userById && userByEmail && userById.id === userByEmail.id) {
    return {
      action: 'exists_match',
      existingUser: userById,
    }
  }

  // 4. No conflicting ID or email found
  return { action: 'create' }
}

// -----------------------------------------------------------------------------
// 4. MAIN PROVISIONING FUNCTION
// -----------------------------------------------------------------------------
export async function provisionStagingAuthAccounts(): Promise<void> {
  console.log('====================================================================')
  console.log('DocuMind AI — Staging Auth Account Provisioning (Admin API)')
  console.log('====================================================================')

  const envCheck = validateProvisioningEnvironment(process.env)
  if (!envCheck.valid) {
    console.error(`\n[FATAL CONFIGURATION ERROR] ${envCheck.error}\n`)
    process.exitCode = 1
    return
  }

  const { supabaseUrl, serviceRoleKey, testPassword } = envCheck
  console.log(`Target Supabase URL: ${supabaseUrl}`)
  console.log(`Personas to provision: ${TARGET_PERSONAS.length}`)
  console.log('--------------------------------------------------------------------')

  // Initialize service-role admin client
  const adminClient = createClient(supabaseUrl!, serviceRoleKey!, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  })

  // Fetch all existing users to evaluate collisions
  console.log('[Phase 1] Querying existing Supabase Auth users via Admin API...')
  const { data: listData, error: listError } = await adminClient.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  })

  if (listError) {
    console.error(`[FATAL] Failed to query auth users from Supabase Admin API: ${listError.message}`)
    process.exitCode = 1
    return
  }

  const existingUsers: User[] = listData?.users || []
  console.log(`  Discovered ${existingUsers.length} existing user account(s) in auth schema.`)

  // Evaluate collisions for all personas before mutating anything
  console.log('\n[Phase 2] Evaluating preflight collision detection across all target personas...')
  let hasCollision = false

  for (const persona of TARGET_PERSONAS) {
    const verdict = evaluatePersonaCollision(persona, existingUsers)
    if (verdict.action === 'collision_id_mismatch') {
      console.error(
        `  [FAIL CLOSED] UUID Collision on ${persona.name}: Fixed ID "${persona.id}" is already ` +
          `claimed by a different user with email "${verdict.conflictingEmail}".`
      )
      hasCollision = true
    } else if (verdict.action === 'collision_email_mismatch') {
      console.error(
        `  [FAIL CLOSED] Email Collision on ${persona.name}: Email "${persona.email}" is already ` +
          `registered under an unexpected UUID "${verdict.conflictingId}".`
      )
      hasCollision = true
    } else if (verdict.action === 'exists_match') {
      console.log(`  [VERIFIED EXISTING] ${persona.name} (${persona.email}) already exists with ID ${persona.id}.`)
    } else {
      console.log(`  [CLEAR FOR CREATION] ${persona.name} (${persona.email}) is available for provisioning.`)
    }
  }

  if (hasCollision) {
    console.error(
      '\n[ABORTED] Fixture collision detected. To protect existing staging data, provisioning cannot proceed.\n' +
        'Please review the conflicting user records or clean up stale test accounts before retrying.'
    )
    process.exitCode = 1
    return
  }

  // Phase 3: Create accounts that do not yet exist
  console.log('\n[Phase 3] Executing idempotent account creation via Auth Admin API...')
  let createdCount = 0
  let existingCount = 0

  for (const persona of TARGET_PERSONAS) {
    const verdict = evaluatePersonaCollision(persona, existingUsers)

    if (verdict.action === 'exists_match') {
      existingCount++
      // Ensure email is confirmed if not already
      if (!verdict.existingUser.email_confirmed_at) {
        console.log(`  Confirming email for existing account ${persona.email}...`)
        const { error: confirmErr } = await adminClient.auth.admin.updateUserById(persona.id, {
          email_confirm: true,
        })
        if (confirmErr) {
          console.warn(`  [WARN] Could not update email_confirm for ${persona.email}: ${confirmErr.message}`)
        }
      }
      continue
    }

    console.log(`  Creating user "${persona.email}" with fixed ID "${persona.id}"...`)
    const { data: createData, error: createError } = await adminClient.auth.admin.createUser({
      id: persona.id,
      email: persona.email,
      password: testPassword,
      email_confirm: true,
      user_metadata: { name: persona.name },
      role: 'authenticated',
    })

    if (createError) {
      console.error(`  [FAILED] Could not create user "${persona.email}": ${createError.message}`)
      process.exitCode = 1
      return
    }

    const createdUser = createData?.user
    if (!createdUser) {
      console.error(`  [FAILED] Admin API returned null user for "${persona.email}".`)
      process.exitCode = 1
      return
    }

    // Verify server honored the fixed UUID
    if (createdUser.id !== persona.id) {
      console.error(
        `  [CRITICAL ERROR] Supabase Admin API did not honor fixed UUID for "${persona.email}".\n` +
          `  Expected: ${persona.id}\n` +
          `  Received: ${createdUser.id}\n` +
          '  Staging tests require fixed UUIDs matching database RLS policies. Aborting.'
      )
      process.exitCode = 1
      return
    }

    console.log(`  [CREATED] ${persona.name} (${persona.email}) successfully provisioned with ID ${createdUser.id}.`)
    createdCount++
  }

  console.log('\n====================================================================')
  console.log('AUTH PROVISIONING SUMMARY')
  console.log('====================================================================')
  console.log(`Total Personas:    ${TARGET_PERSONAS.length}`)
  console.log(`Newly Created:     ${createdCount}`)
  console.log(`Existing Verified: ${existingCount}`)
  console.log('Status:            SUCCESS (All 5 test accounts ready for staging)')
  console.log('====================================================================')
  console.log('\nNext step: Execute `supabase/tests/storage/seed_staging_test_accounts.sql` in Supabase SQL Editor')
  console.log('to seed organization memberships and document metadata fixtures.\n')
}

// -----------------------------------------------------------------------------
// 5. OFFLINE UNIT TESTS (--test-helpers)
// -----------------------------------------------------------------------------
export function runProvisioningHelperUnitTests(): void {
  console.log('====================================================================')
  console.log('DocuMind AI — Auth Provisioning Helper Unit Test Suite')
  console.log('====================================================================')

  let passed = 0
  let failed = 0

  function assert(condition: boolean, title: string): void {
    if (condition) {
      console.log(`  [PASS] ${title}`)
      passed++
    } else {
      console.error(`  [FAIL] ${title}`)
      failed++
      process.exitCode = 1
    }
  }

  // 1. Environment Guard Tests
  console.log('\n[Unit Tests: Environment & Secret Guarding]')
  assert(
    !validateProvisioningEnvironment({ VITE_SUPABASE_SERVICE_ROLE_KEY: 'secret' }).valid,
    'Unit P1.1: Rejects VITE_SUPABASE_SERVICE_ROLE_KEY to prevent frontend leakage'
  )
  assert(
    !validateProvisioningEnvironment({}).valid,
    'Unit P1.2: Rejects execution when CONFIRM_STAGING_PROVISION_ENV is missing'
  )
  assert(
    !validateProvisioningEnvironment({
      CONFIRM_STAGING_PROVISION_ENV: 'staging',
      SUPABASE_URL: 'https://staging.supabase.co',
      EXPECTED_STAGING_SUPABASE_URL: 'https://prod.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'key',
      TEST_USER_PASSWORD: 'Password123!',
    }).valid,
    'Unit P1.3: Rejects mismatched SUPABASE_URL and EXPECTED_STAGING_SUPABASE_URL'
  )
  assert(
    !validateProvisioningEnvironment({
      CONFIRM_STAGING_PROVISION_ENV: 'staging',
      SUPABASE_URL: 'https://staging.supabase.co',
      EXPECTED_STAGING_SUPABASE_URL: 'https://staging.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: '',
      TEST_USER_PASSWORD: 'Password123!',
    }).valid,
    'Unit P1.4: Rejects empty SUPABASE_SERVICE_ROLE_KEY'
  )
  assert(
    !validateProvisioningEnvironment({
      CONFIRM_STAGING_PROVISION_ENV: 'staging',
      SUPABASE_URL: 'https://staging.supabase.co',
      EXPECTED_STAGING_SUPABASE_URL: 'https://staging.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'secret-key',
      TEST_USER_PASSWORD: 'short',
    }).valid,
    'Unit P1.5: Rejects passwords shorter than 8 characters'
  )
  assert(
    validateProvisioningEnvironment({
      CONFIRM_STAGING_PROVISION_ENV: 'staging',
      SUPABASE_URL: 'https://staging.supabase.co',
      EXPECTED_STAGING_SUPABASE_URL: 'https://staging.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'secret-key',
      TEST_USER_PASSWORD: 'StrongPassword123!',
    }).valid,
    'Unit P1.6: Valid environment passes check'
  )

  // 2. Collision Detection Logic Tests
  console.log('\n[Unit Tests: Collision Detection & Fail-Closed Logic]')
  const persona: TestPersonaFixture = {
    id: '11111111-1111-1111-1111-111111111111',
    email: 'owner_a@test.local',
    name: 'Owner Alpha',
    role: 'authenticated',
    orgId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    orgRole: 'owner',
  }

  // Scenario 1: Clean slate -> Create
  const cleanSlate: User[] = []
  assert(
    evaluatePersonaCollision(persona, cleanSlate).action === 'create',
    'Unit P2.1: Clean slate results in "create" action'
  )

  // Scenario 2: Perfect match -> Exists match (idempotent)
  const matchingExisting: User[] = [
    {
      id: '11111111-1111-1111-1111-111111111111',
      email: 'owner_a@test.local',
      app_metadata: {},
      user_metadata: { name: 'Owner Alpha' },
      aud: 'authenticated',
      created_at: new Date().toISOString(),
    } as User,
  ]
  assert(
    evaluatePersonaCollision(persona, matchingExisting).action === 'exists_match',
    'Unit P2.2: Exact UUID and email match results in "exists_match" action'
  )

  // Scenario 3: UUID Collision -> Fail Closed
  const idCollision: User[] = [
    {
      id: '11111111-1111-1111-1111-111111111111',
      email: 'someone_else@company.com',
      app_metadata: {},
      user_metadata: {},
      aud: 'authenticated',
      created_at: new Date().toISOString(),
    } as User,
  ]
  const idCollisionVerdict = evaluatePersonaCollision(persona, idCollision)
  assert(
    idCollisionVerdict.action === 'collision_id_mismatch' &&
      idCollisionVerdict.conflictingEmail === 'someone_else@company.com',
    'Unit P2.3: UUID claimed by another email triggers "collision_id_mismatch" (fail-closed)'
  )

  // Scenario 4: Email Collision -> Fail Closed
  const emailCollision: User[] = [
    {
      id: '99999999-9999-9999-9999-999999999999',
      email: 'owner_a@test.local',
      app_metadata: {},
      user_metadata: {},
      aud: 'authenticated',
      created_at: new Date().toISOString(),
    } as User,
  ]
  const emailCollisionVerdict = evaluatePersonaCollision(persona, emailCollision)
  assert(
    emailCollisionVerdict.action === 'collision_email_mismatch' &&
      emailCollisionVerdict.conflictingId === '99999999-9999-9999-9999-999999999999',
    'Unit P2.4: Email registered under another UUID triggers "collision_email_mismatch" (fail-closed)'
  )

  console.log('--------------------------------------------------------------------')
  console.log(`AUTH HELPER UNIT TESTS: ${passed}/${passed + failed} passed | ${failed} failed`)
  console.log('====================================================================')
}

// -----------------------------------------------------------------------------
// 6. ENTRY POINT
// -----------------------------------------------------------------------------
const isTestHelpersMode = process.argv.includes('--test-helpers')

if (isTestHelpersMode) {
  runProvisioningHelperUnitTests()
} else {
  provisionStagingAuthAccounts().catch((err) => {
    console.error('[FATAL UNCAUGHT ERROR]', err)
    process.exitCode = 1
  })
}
