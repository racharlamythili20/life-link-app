// LifeLink_Backend/test_integration_suite.js
// Live Full-Stack API & MongoDB Integration Test Suite (No mocks)
require('dotenv').config();
const assert = require('assert');
const http = require('http');
const mongoose = require('mongoose');
const app = require('./src/app');
const { initializeSocket } = require('./src/socket');
const { connectDB } = require('./src/config/database');
const User = require('./src/models/User');
const BloodInventory = require('./src/models/BloodInventory');
const BloodRequest = require('./src/models/BloodRequest');

let server;
let BASE_URL;

async function req(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function run() {
  console.log('====================================================');
  console.log('🧪 LIFELINK BACKEND — LIVE INTEGRATION TEST SUITE');
  console.log('====================================================\n');

  await connectDB();
  server = http.createServer(app);
  initializeSocket(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  BASE_URL = `http://127.0.0.1:${port}/api`;
  console.log(`✅ Test server listening on ${BASE_URL}`);

  const ts = Date.now();
  const createdUserIds = [];
  const createdReqIds = [];

  try {
    // 1. Validation checks on registration
    const badPass = await req('POST', '/auth/register', {
      name: 'Short Pass',
      email: `badpass_${ts}@test.lifelink.com`,
      password: '123',
      role: 'donor',
      bloodGroup: 'A+',
    });
    assert.strictEqual(badPass.status, 400, 'Expected 400 for short password');
    console.log('✅ [1/9] Short password validation rejected (400)');

    // 2. Register Hospital + create inventory
    const hospReg = await req('POST', '/auth/register', {
      name: `Test Hospital ${ts}`,
      email: `hosp_${ts}@test.lifelink.com`,
      password: 'Password@123',
      phone: '+91 98765 43210',
      role: 'hospital',
    });
    assert.strictEqual(hospReg.status, 201, `Expected 201 for hospital registration, got ${hospReg.status}: ${JSON.stringify(hospReg.data)}`);
    assert(hospReg.data.accessToken, 'Hospital accessToken missing');
    const hospToken = hospReg.data.accessToken;
    const hospId = hospReg.data.user._id;
    createdUserIds.push(hospId);

    await BloodInventory.create({
      hospital: hospId,
      inventory: {
        'A+': { units: 10, lastUpdated: new Date() },
        'A-': { units: 4, lastUpdated: new Date() },
        'B+': { units: 6, lastUpdated: new Date() },
        'B-': { units: 2, lastUpdated: new Date() },
        'AB+': { units: 5, lastUpdated: new Date() },
        'AB-': { units: 1, lastUpdated: new Date() },
        'O+': { units: 8, lastUpdated: new Date() },
        'O-': { units: 3, lastUpdated: new Date() },
      },
    });
    console.log('✅ [2/9] Hospital registered & inventory initialized');

    // 3. Register Compatible Donor (A+) and Incompatible Donor (B+)
    const donorAReg = await req('POST', '/auth/register', {
      name: 'Donor A Plus',
      email: `donora_${ts}@test.lifelink.com`,
      password: 'Password@123',
      phone: '09876543211',
      role: 'donor',
      bloodGroup: 'A+',
      age: 26,
      weight: 68,
    });
    assert.strictEqual(donorAReg.status, 201, `Expected 201 for donor A+, got ${donorAReg.status}: ${JSON.stringify(donorAReg.data)}`);
    const donorAToken = donorAReg.data.accessToken;
    createdUserIds.push(donorAReg.data.user._id);

    const donorBReg = await req('POST', '/auth/register', {
      name: 'Donor B Plus',
      email: `donorb_${ts}@test.lifelink.com`,
      password: 'Password@123',
      role: 'donor',
      bloodGroup: 'B+',
    });
    assert.strictEqual(donorBReg.status, 201);
    const donorBToken = donorBReg.data.accessToken;
    createdUserIds.push(donorBReg.data.user._id);
    console.log('✅ [3/9] Compatible (A+) & Incompatible (B+) donors registered');

    // 4. Duplicate email check + Login + /auth/me
    const dupEmail = await req('POST', '/auth/register', {
      name: 'Duplicate',
      email: `donora_${ts}@test.lifelink.com`,
      password: 'Password@123',
      role: 'donor',
      bloodGroup: 'A+',
    });
    assert.strictEqual(dupEmail.status, 409, 'Expected 409 for duplicate email');

    const loginRes = await req('POST', '/auth/login', {
      email: `donora_${ts}@test.lifelink.com`,
      password: 'Password@123',
    });
    assert.strictEqual(loginRes.status, 200);
    const meRes = await req('GET', '/auth/me', null, loginRes.data.accessToken);
    assert.strictEqual(meRes.status, 200);
    assert.strictEqual(meRes.data.user.email, `donora_${ts}@test.lifelink.com`);
    console.log('✅ [4/9] Duplicate email rejection, login & /auth/me verified');

    // 5. Register Patient / Receiver & Create Blood Request (A+)
    const patReg = await req('POST', '/auth/register', {
      name: 'Patient Receiver',
      email: `patient_${ts}@test.lifelink.com`,
      password: 'Password@123',
      role: 'receiver',
    });
    assert.strictEqual(patReg.status, 201);
    const patToken = patReg.data.accessToken;
    createdUserIds.push(patReg.data.user._id);

    const createReq = await req('POST', '/requests', {
      patientName: 'Integration Patient',
      patientAge: 34,
      contactNumber: '+919000000099',
      bloodGroup: 'A+',
      unitsRequired: 2,
      hospitalName: `Test Hospital ${ts}`,
      hospital: hospId,
      medicalReason: 'Scheduled Surgery',
      priority: 'high',
      location: { type: 'Point', coordinates: [80.2707, 13.0827], address: 'Chennai' },
    }, hospToken);
    assert.strictEqual(createReq.status, 201, `Expected 201 for create request, got ${createReq.status}`);
    const reqId = createReq.data.request._id;
    createdReqIds.push(reqId);
    console.log('✅ [5/9] Blood request created & persisted');

    // 6. Incompatible donor (B+) must be rejected when accepting A+ request
    const rejectB = await req('PUT', `/requests/${reqId}/accept`, null, donorBToken);
    assert.strictEqual(rejectB.status, 400, `Expected 400 for incompatible B+ donor, got ${rejectB.status}`);
    console.log('✅ [6/9] Incompatible blood group (B+ -> A+) rejected (400)');

    // 7. Compatible donor (A+) accepts & completes 2 units -> inventory increments 10 -> 12
    const acceptA = await req('PUT', `/requests/${reqId}/accept`, null, donorAToken);
    assert.strictEqual(acceptA.status, 200, `Expected 200 for accept, got ${acceptA.status}`);

    const completeA = await req('PUT', `/requests/${reqId}/complete`, { units: 2 }, donorAToken);
    assert.strictEqual(completeA.status, 200, `Expected 200 for complete, got ${completeA.status}`);

    const invAfterDonation = await req('GET', `/hospitals/${hospId}/inventory`, null, hospToken);
    assert.strictEqual(invAfterDonation.status, 200);
    assert.strictEqual(invAfterDonation.data.inventory.inventory['A+'].units, 12, 'Expected A+ units to increment from 10 to 12');
    console.log('✅ [7/9] Donor accept + complete incremented hospital inventory (10 -> 12)');

    // 8. Patient creates request & hospital fulfills -> inventory decrements 12 -> 11
    const patReq = await req('POST', '/requests', {
      patientName: 'Emergency Patient',
      patientAge: 28,
      contactNumber: '+919000000088',
      bloodGroup: 'A+',
      unitsRequired: 1,
      hospitalName: `Test Hospital ${ts}`,
      hospital: hospId,
      medicalReason: 'Emergency',
      priority: 'critical',
      location: { type: 'Point', coordinates: [80.2707, 13.0827], address: 'Chennai' },
    }, patToken);
    assert.strictEqual(patReq.status, 201);
    createdReqIds.push(patReq.data.request._id);

    const fulfillRes = await req('PUT', `/requests/${patReq.data.request._id}/fulfill`, null, hospToken);
    assert.strictEqual(fulfillRes.status, 200, `Expected 200 for fulfill, got ${fulfillRes.status}`);

    const invAfterFulfill = await req('GET', `/hospitals/${hospId}/inventory`, null, hospToken);
    assert.strictEqual(invAfterFulfill.data.inventory.inventory['A+'].units, 11, 'Expected A+ units to decrement from 12 to 11');
    console.log('✅ [8/9] Hospital fulfilled patient request & inventory decremented (12 -> 11)');

    // 9. Public stats & logout
    const statsRes = await req('GET', '/requests/stats');
    assert.strictEqual(statsRes.status, 200);
    assert(typeof statsRes.data.total === 'number', 'Stats total must be a number');
    const logoutRes = await req('POST', '/auth/logout', {}, donorAToken);
    assert.strictEqual(logoutRes.status, 200);
    console.log('✅ [9/9] Public stats & logout verified');

    console.log('\n🎉 ALL 9 LIVE INTEGRATION TESTS PASSED (100%)\n');
  } finally {
    // Clean up test records
    if (createdReqIds.length) {
      await BloodRequest.deleteMany({ _id: { $in: createdReqIds } }).catch(() => {});
    }
    if (createdUserIds.length) {
      await BloodInventory.deleteMany({ hospital: { $in: createdUserIds } }).catch(() => {});
      await User.deleteMany({ _id: { $in: createdUserIds } }).catch(() => {});
    }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.disconnect().catch(() => {});
  }
}

run().catch((err) => {
  console.error('❌ INTEGRATION SUITE FAILED:', err);
  process.exit(1);
});
