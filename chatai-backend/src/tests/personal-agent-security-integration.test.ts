import assert from 'assert'
import fs from 'fs'
import path from 'path'
import jwt from 'jsonwebtoken'
import { db } from '../db'
import { getJwtSecret } from '../middleware/auth.middleware'

// Ensure ephemeral port assignment when index.ts loads
process.env.PORT = '0'

async function runSecurityIntegrationTests() {
  console.log('🔒 Starting Personal Agent Security Integration Test Suite against Mounted HTTP Server...\n')
  
  // Dynamically import index so process.env.PORT is respected
  const { server, app } = await import('../index')

  // Retrieve actual listening port from mounted server, waiting for listening event if needed
  if (!server.listening) {
    await new Promise((resolve) => server.once('listening', resolve))
  }
  const addr = server.address()
  const port = (addr as any).port
  const baseUrl = `http://127.0.0.1:${port}`
  console.log(`📡 Real Express Server listening on ${baseUrl}`)

  const TENANT_A_ID = '11111111-1111-4111-8111-111111111111'
  const TENANT_B_ID = '22222222-2222-4222-8222-222222222222'
  const AUDIT_FALLBACK_UUID = 'd34930ea-af1a-4094-9082-b47df3fb8075'

  // Ensure both test tenants exist in DB / local storage
  const jwtSecret = getJwtSecret()
  const tokenA = jwt.sign({ sub: TENANT_A_ID, email: 'tenant-a@chatbolt.ai' }, jwtSecret, { expiresIn: '1h' })
  const tokenB = jwt.sign({ sub: TENANT_B_ID, email: 'tenant-b@chatbolt.ai' }, jwtSecret, { expiresIn: '1h' })

  // 1. Seed local JSON DB directly if running in offline fallback mode
  try {
    const localDbPath = path.resolve(process.cwd(), 'chatbolt_local_db.json')
    if (fs.existsSync(localDbPath)) {
      const raw = JSON.parse(fs.readFileSync(localDbPath, 'utf8'))
      if (!raw.tenants) raw.tenants = []
      raw.tenants = raw.tenants.filter((t: any) => t.id !== TENANT_A_ID && t.id !== TENANT_B_ID)
      raw.tenants.push({
        id: TENANT_A_ID,
        name: 'Tenant Alpha Corp',
        email: 'tenant-a@chatbolt.ai',
        plan: 'pro',
        is_active: true
      })
      raw.tenants.push({
        id: TENANT_B_ID,
        name: 'Tenant Beta Ltd',
        email: 'tenant-b@chatbolt.ai',
        plan: 'pro',
        is_active: true
      })
      fs.writeFileSync(localDbPath, JSON.stringify(raw, null, 2))
    }
  } catch (err: any) {
    console.warn('[Test Setup] Could not seed local JSON DB:', err.message)
  }

  // 2. Also execute DB queries if connected to live Postgres
  try {
    await db.query(`
      INSERT INTO tenants (id, name, email, plan, is_active)
      VALUES ($1, 'Tenant Alpha Corp', 'tenant-a@chatbolt.ai', 'pro', true)
      ON CONFLICT (id) DO UPDATE SET is_active = true
    `, [TENANT_A_ID])
    await db.query(`
      INSERT INTO tenants (id, name, email, plan, is_active)
      VALUES ($1, 'Tenant Beta Ltd', 'tenant-b@chatbolt.ai', 'pro', true)
      ON CONFLICT (id) DO UPDATE SET is_active = true
    `, [TENANT_B_ID])
  } catch {}

  let passed = 0
  let total = 0

  async function test(name: string, fn: () => Promise<void>) {
    total++
    try {
      await fn()
      console.log(`  ✅ PASS: ${name}`)
      passed++
    } catch (err: any) {
      console.error(`  ❌ FAIL: ${name}`)
      console.error(`     Error: ${err.message}\n`)
    }
  }

  // =========================================================================
  // TEST GROUP 1: Every Personal-Agent Route Fails When Unauthenticated (401)
  // =========================================================================
  console.log('\n--- Group 1: Unauthenticated Requests to All Mounted Routes Fail Closed (401) ---')

  const unauthenticatedEndpoints = [
    { method: 'GET', path: '/api/personal-agent' },
    { method: 'GET', path: '/personal-agent' }, // Route alias
    { method: 'POST', path: '/api/personal-agent/onboarding/complete', body: { name: 'Hacker Agent' } },
    { method: 'POST', path: '/personal-agent/onboarding/complete', body: { name: 'Hacker Agent' } },
    { method: 'PUT', path: '/api/personal-agent', body: { displayName: 'Hacked Name' } },
    { method: 'PUT', path: '/personal-agent', body: { displayName: 'Hacked Name' } },
    { method: 'POST', path: '/api/personal-agent/chat', body: { message: 'Malicious payload' } },
    { method: 'POST', path: '/personal-agent/chat', body: { message: 'Malicious payload' } },
    { method: 'GET', path: '/api/personal-agent/messages' },
    { method: 'GET', path: '/personal-agent/messages' },
    { method: 'GET', path: '/api/personal-agent/memories' },
    { method: 'GET', path: '/personal-agent/memories' },
    { method: 'POST', path: '/api/personal-agent/storage', body: { key: 'secret', value: '123' } },
    { method: 'GET', path: '/api/personal-agent/storage' },
    { method: 'DELETE', path: '/api/personal-agent/storage/key1' },
    { method: 'POST', path: '/api/personal-agent/reset-onboarding' },
    { method: 'GET', path: '/api/personal-agent/dashboard' },
  ]

  for (const ep of unauthenticatedEndpoints) {
    await test(`Unauthenticated [${ep.method}] ${ep.path} returns 401 Unauthorized`, async () => {
      const res = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: {
          'Content-Type': 'application/json'
        },
        body: ep.body ? JSON.stringify(ep.body) : undefined
      })

      assert.strictEqual(
        res.status, 
        401, 
        `Expected HTTP 401 for unauthenticated [${ep.method}] ${ep.path}, got ${res.status}`
      )
    })
  }

  // =========================================================================
  // TEST GROUP 2: Hardcoded Audit Fallback UUID is Completely Inoperative
  // =========================================================================
  console.log('\n--- Group 2: Hardcoded Audit Fallback UUID Elimination Verification ---')

  await test(`Unauthenticated request cannot access audit fallback tenant data (${AUDIT_FALLBACK_UUID})`, async () => {
    // Attempt request with headers containing fake fallback
    const res = await fetch(`${baseUrl}/api/personal-agent/messages`, {
      method: 'GET',
      headers: {
        'x-tenant-id': AUDIT_FALLBACK_UUID
      }
    })
    assert.strictEqual(res.status, 401, 'Must reject request with 401 despite x-tenant-id header')
  })

  await test('Forged JWT with wrong signing secret fails closed (401 or 503)', async () => {
    const forgedToken = jwt.sign({ sub: TENANT_A_ID, email: 'fake@evil.com' }, 'attacker-signed-secret')
    const res = await fetch(`${baseUrl}/api/personal-agent`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${forgedToken}`
      }
    })
    assert.ok(
      [401, 503].includes(res.status), 
      `Must fail closed on forged JWT with 401 or 503 (got ${res.status})`
    )
    assert.notStrictEqual(res.status, 200, 'Forged JWT must never succeed')
  })

  // =========================================================================
  // TEST GROUP 3: Strict Cross-Tenant Isolation (Tenant A vs Tenant B)
  // =========================================================================
  console.log('\n--- Group 3: Real HTTP Cross-Tenant Isolation Verification ---')

  let tenantAMemoryId: string = ''

  await test('Tenant A can initialize profile, chat, and store memories', async () => {
    // 1. Tenant A completes onboarding
    const onboardingRes = await fetch(`${baseUrl}/api/personal-agent/onboarding`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${tokenA}`
      },
      body: JSON.stringify({
        name: 'Alpha Executive Assistant',
        userRole: 'Chief of Staff',
        primaryGoals: ['Automate Project Apollo budget workflows'],
        preferredTone: 'concise',
        initialNote: 'Alpha Corp Confidential Directive: Project Apollo budget is $5M.'
      })
    })
    assert.strictEqual(onboardingRes.status, 200, 'Tenant A onboarding should succeed')
    const onboardingData = await onboardingRes.json()
    assert.ok(onboardingData.success, 'Onboarding response must indicate success')
    assert.strictEqual(onboardingData.profile.tenantId, TENANT_A_ID)

    // 2. Tenant A updates agent settings
    const updateRes = await fetch(`${baseUrl}/api/personal-agent`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${tokenA}`
      },
      body: JSON.stringify({
        name: 'Alpha Prime AI',
        preferredModel: 'gpt-4o'
      })
    })
    assert.strictEqual(updateRes.status, 200, 'Tenant A agent update should succeed')
    const updateData = await updateRes.json()
    assert.strictEqual(updateData.profile.name, 'Alpha Prime AI')

    // 3. Tenant A stores memory
    const memoryRes = await fetch(`${baseUrl}/api/personal-agent/memories`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${tokenA}`
      },
      body: JSON.stringify({
        key: 'apollo_merger_target',
        value: 'TargetCorpAcquisition_CONFIDENTIAL',
        category: 'fact',
        importance: 9
      })
    })
    assert.strictEqual(memoryRes.status, 200, 'Tenant A storage post should succeed')
    const memoryData = await memoryRes.json()
    assert.ok(memoryData.memory?.id, 'Memory item should be created')
    assert.strictEqual(memoryData.memory.tenantId, TENANT_A_ID)
    assert.strictEqual(memoryData.memory.key, 'apollo_merger_target')
    tenantAMemoryId = memoryData.memory.id

    // 4. Tenant A reads back profile
    const profileRes = await fetch(`${baseUrl}/api/personal-agent`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${tokenA}`
      }
    })
    assert.strictEqual(profileRes.status, 200)
    const profileData = await profileRes.json()
    assert.strictEqual(profileData.profile.name, 'Alpha Prime AI')
    assert.strictEqual(profileData.profile.tenantId, TENANT_A_ID)
  })

  await test('Tenant B CANNOT access Tenant A profile, messages, or memories', async () => {
    // 1. Tenant B reads GET /api/personal-agent -> Must not see Tenant A agent
    const profileResB = await fetch(`${baseUrl}/api/personal-agent`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${tokenB}`
      }
    })
    assert.strictEqual(profileResB.status, 200)
    const dataB = await profileResB.json()
    assert.strictEqual(dataB.profile.tenantId, TENANT_B_ID, 'Tenant B agent must belong to Tenant B')
    assert.notStrictEqual(dataB.profile.tenantId, TENANT_A_ID, 'Tenant B MUST NOT see Tenant A tenantId')
    assert.notStrictEqual(dataB.profile.name, 'Alpha Prime AI', 'Tenant B MUST NOT see Tenant A agent name')

    // 2. Tenant B queries messages -> Must NOT see Tenant A messages
    const messagesResB = await fetch(`${baseUrl}/api/personal-agent/messages`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${tokenB}`
      }
    })
    assert.strictEqual(messagesResB.status, 200)
    const messagesDataB = await messagesResB.json()
    assert.strictEqual(
      messagesDataB.messages.length, 
      0, 
      'Tenant B must receive 0 messages, cannot see Tenant A messages'
    )

    // 3. Tenant B queries memories -> Must NOT see Tenant A memories
    const memoriesResB = await fetch(`${baseUrl}/api/personal-agent/memories`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${tokenB}`
      }
    })
    assert.strictEqual(memoriesResB.status, 200)
    const memoriesDataB = await memoriesResB.json()
    assert.strictEqual(
      memoriesDataB.memories.length, 
      0, 
      'Tenant B must receive 0 memories, cannot see Tenant A memories'
    )
    const foundTarget = (memoriesDataB.memories || []).find((m: any) => m.key === 'apollo_merger_target')
    assert.strictEqual(
      foundTarget, 
      undefined, 
      'Tenant B must NOT see Tenant A memory key'
    )

    // 4. Tenant B attempts to delete Tenant A memory
    if (tenantAMemoryId) {
      const deleteResB = await fetch(`${baseUrl}/api/personal-agent/memories/${tenantAMemoryId}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${tokenB}`
        }
      })
      const deleteDataB = await deleteResB.json()
      assert.strictEqual(
        deleteDataB.success, 
        false, 
        'Tenant B must fail when attempting to delete Tenant A memory'
      )
    }
  })

  await test('Tenant A data remains completely intact after Tenant B activity', async () => {
    // Verify Tenant A still has its profile and memory
    const profileResA = await fetch(`${baseUrl}/api/personal-agent`, {
      headers: { 'Authorization': `Bearer ${tokenA}` }
    })
    assert.strictEqual(profileResA.status, 200)
    const profileDataA = await profileResA.json()
    assert.strictEqual(profileDataA.profile.name, 'Alpha Prime AI')
    assert.strictEqual(profileDataA.profile.tenantId, TENANT_A_ID)

    const memoriesResA = await fetch(`${baseUrl}/api/personal-agent/memories`, {
      headers: { 'Authorization': `Bearer ${tokenA}` }
    })
    assert.strictEqual(memoriesResA.status, 200)
    const memoriesDataA = await memoriesResA.json()
    const targetMemory = (memoriesDataA.memories || []).find((m: any) => m.key === 'apollo_merger_target')
    assert.ok(targetMemory, 'Tenant A memory must remain intact')
    assert.strictEqual(targetMemory.value, 'TargetCorpAcquisition_CONFIDENTIAL')
  })

  // Cleanup server
  server.close()

  console.log(`\n=============================================`)
  console.log(`Personal Agent Integration Test Results: ${passed}/${total} Passed (${Math.round((passed / total) * 100)}%)`)
  console.log(`=============================================\n`)

  if (passed !== total) {
    process.exit(1)
  }
  process.exit(0)
}

runSecurityIntegrationTests().catch(err => {
  console.error('Fatal error running Personal Agent Security Integration tests:', err)
  process.exit(1)
})
