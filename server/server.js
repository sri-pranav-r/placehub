require('dotenv').config({ override: true }); // values in .env win over inherited env vars
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const connectDB = require('./config/db');

// No JWT_SECRET in .env: generate one once and keep it in server/.data (git-ignored),
// so logins survive restarts without any setup step
if (!process.env.JWT_SECRET) {
  const secretFile = path.join(__dirname, '.data', 'jwt-secret');
  if (!fs.existsSync(secretFile)) {
    fs.mkdirSync(path.dirname(secretFile), { recursive: true });
    fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'));
  }
  process.env.JWT_SECRET = fs.readFileSync(secretFile, 'utf8').trim();
  console.log('JWT_SECRET not set in .env - using the generated secret in server/.data/jwt-secret');
}

const app = require('./app'); // after JWT_SECRET is set

const PORT = process.env.PORT || 5000;

connectDB()
  .then(async ({ builtIn }) => {
    // Load sample data the first time the built-in database starts (it is empty then).
    // exists() reads real documents; estimatedDocumentCount() can report 0 after a killed restart.
    if (builtIn && !(await require('./models/User').exists({}))) {
      await require('./seed').seed();
    }
    app.listen(PORT, () => console.log(`API running at http://localhost:${PORT}`));
  })
  .catch((err) => {
    console.error('Could not connect to MongoDB:', err.message);
    process.exit(1);
  });
