// Owner recovery for an admin who lost the authenticator app AND the backup codes.
// Run it only where you control the server: Render Shell, or locally with the production MONGODB_URI.
// Usage: node reset-admin-mfa.js <admin-email> --confirm
// Effect: turns two-step verification off, deletes the secret and backup codes, and signs out every session.
// The admin then signs in with the email code and sets up a new authenticator right away.
require('dotenv').config();
const { connectDB } = require('./config/db');
const { User } = require('./models');

(async () => {
  const email = String(process.argv[2] || '').toLowerCase().trim();
  if (!email || !process.argv.includes('--confirm')) {
    console.error('Usage: node reset-admin-mfa.js <admin-email> --confirm');
    process.exit(1);
  }
  try {
    await connectDB();
    const user = await User.findOne({ email, role: 'admin' });
    if (!user) throw new Error(`No admin account found for ${email}`);
    await User.updateOne({ _id: user._id }, {
      $set: { mfaEnabled: false, mfaEnabledAt: null, mfaSecretEnc: '', mfaLastStep: 0, mfaBackupHashes: [] },
      $inc: { sessionVersion: 1 }
    });
    console.log(`Two-step verification reset for ${email}. All existing sessions are signed out.`);
    console.log('Next: sign in with the email code, then set up a new authenticator in the admin panel and save the new backup codes.');
    process.exit(0);
  } catch (e) {
    console.error('Reset failed:', e.message);
    process.exit(1);
  }
})();
