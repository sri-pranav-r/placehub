// API tests on a temporary in-memory MongoDB. They never read server/.env, so they cannot touch a real database.
process.env.JWT_SECRET = 'test-secret';

const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../app');
const { seed } = require('../seed');

let mongo;
let server;
let base;

async function call(method, path, { token, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

async function login(email, password) {
  const { status, data } = await call('POST', '/api/auth/login', { body: { email, password } });
  assert.equal(status, 200);
  return data.token;
}

const admin = () => login('admin@placement.test', 'admin123');
const arjun = () => login('arjun.nair@example.com', 'student123');

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('placehub-test'));
  await seed();
  server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server?.close();
  await mongoose.disconnect();
  await mongo?.stop();
});

test('public stats need no login', async () => {
  const { status, data } = await call('GET', '/api/public/stats');
  assert.equal(status, 200);
  assert.equal(data.students, 8);
});

test('a wrong password is refused', async () => {
  const { status } = await call('POST', '/api/auth/login', {
    body: { email: 'admin@placement.test', password: 'wrong' },
  });
  assert.equal(status, 401);
});

test('admin routes refuse visitors and students', async () => {
  assert.equal((await call('GET', '/api/students')).status, 401);
  assert.equal((await call('GET', '/api/students', { token: await arjun() })).status, 403);
  assert.equal((await call('GET', '/api/students', { token: await admin() })).status, 200);
});

test('students only see drives they qualify for, and cannot apply to others', async () => {
  const token = await arjun(); // CGPA 6.4 with 2 backlogs
  const eligible = (await call('GET', '/api/me/eligible', { token })).data.eligibleDrives;
  assert.deepEqual(eligible.map((d) => d.company.name), ['TCS']);

  const drives = (await call('GET', '/api/drives', { token })).data;
  const bosch = drives.find((d) => d.company.name === 'Bosch');
  const res = await call('POST', '/api/me/applications', { token, body: { drive: bosch._id } });
  assert.equal(res.status, 400);
  assert.match(res.data.error, /Not eligible/);
});

test('merging duplicate students keeps one record', async () => {
  const token = await admin();
  const students = (await call('GET', '/api/students', { token })).data;
  const [keep, remove] = students.filter((s) => s.name === 'Rahul Menon');
  const res = await call('POST', '/api/students/merge', { token, body: { keepId: keep._id, removeId: remove._id } });
  assert.equal(res.status, 200);
  const left = (await call('GET', '/api/students', { token })).data.filter((s) => s.name === 'Rahul Menon');
  assert.equal(left.length, 1);
  assert.ok(left[0].skills.includes('Docker') && left[0].skills.includes('React'));
});

test('an unknown API route returns 404', async () => {
  assert.equal((await call('GET', '/api/nope')).status, 404);
});
