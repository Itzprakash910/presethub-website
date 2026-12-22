require('dotenv').config();
const bcrypt = require('bcryptjs');
const { connectDB } = require('./config/db');
const { User } = require('./models');

(async () => {
  try {
    const deleteEmail = String(process.argv.find((arg, i) => arg === '--delete-admin' && process.argv[i + 1]) ? process.argv[process.argv.findIndex(arg => arg === '--delete-admin') + 1] : '').toLowerCase().trim();
    const deletePlaceholders = process.argv.includes('--delete-placeholder-admins');
    const migrateLegacyRole = process.argv.includes('--migrate-legacy-role');
    const email = String(process.env.ADMIN_EMAIL || '').toLowerCase().trim();
    const password = String(process.env.ADMIN_PASSWORD || '');
    await connectDB();
    if (deletePlaceholders) {
      const result = await User.deleteMany({ role: 'admin', email: /@(example\.(com|org|net)|test\.com|domain\.com)$|^your-admin-email@/i });
      console.log(`Placeholder admin accounts deleted: ${result.deletedCount}`);
      process.exit(0);
    }
    if (deleteEmail) {
      const user = await User.findOne({ email: deleteEmail });
      if (!user) throw new Error(`Admin account not found: ${deleteEmail}`);
      if (user.role !== 'admin') throw new Error(`Account is not an admin: ${deleteEmail}`);
      if (user.adminRole === 'super') {
        const superCount = await User.countDocuments({ role: 'admin', adminRole: 'super' });
        if (superCount <= 1) throw new Error('Cannot delete the last Super Admin.');
      }
      await User.deleteOne({ _id: user._id });
      console.log(`Admin deleted: ${deleteEmail}`);
      process.exit(0);
    }
    if (!email) throw new Error('Set ADMIN_EMAIL');
    let user = await User.findOne({ email });
    const usernameBase = email.split('@')[0].replace(/[^a-z0-9_]/g, '').slice(0, 24) || 'admin';
    if (user && user.role !== 'admin') throw new Error('The configured email already belongs to a non-admin account. Refusing automatic privilege escalation; verify ownership and use a separate admin email.');
    if (user && migrateLegacyRole) {
      if (user.adminRole) throw new Error('This admin already has an admin role; no changes were made.');
      user.adminRole = 'super';
      user.sessionVersion = Number(user.sessionVersion || 0) + 1;
      await user.save();
      console.log(`Legacy admin role migrated to Super Admin: ${email}`);
      process.exit(0);
    }
    if (!user) {
      if (!password) throw new Error('Set ADMIN_PASSWORD');
      if (password.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters');
      let username = usernameBase;
      for (let i = 1; await User.exists({ username }) && i < 1000; i++) username = `${usernameBase}${i}`;
      user = new User({ email, username, name: 'PresetHub Admin', role: 'admin', adminRole: 'super', verified: true, status: 'active' });
    } else {
      throw new Error('An admin account with this email already exists. Use the admin panel password-reset flow instead of overwriting its password from an environment variable. For an older admin with no role, run this command with --migrate-legacy-role after verifying the account.');
    }
    user.password = await bcrypt.hash(password, 12);
    user.sessionVersion = Number(user.sessionVersion || 0) + 1;
    await user.save();
    console.log(`Admin ready: ${email}`);
    process.exit(0);
  } catch (err) {
    console.error('Create admin failed:', err.message);
    process.exit(1);
  }
})();
