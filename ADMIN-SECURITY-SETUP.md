# PresetHub Admin Security Setup

## Bootstrap the first Super Admin

Set these values in the private backend `.env` file or the hosting provider's environment settings (Render: Service → Environment):

```env
ADMIN_USERNAME=iamomprakash
ADMIN_EMAIL=boy7676544@gmail.com
ADMIN_PASSWORD=<a new unique password of at least 16 characters>
ADMIN_PATH=<a random secret path of at least 20 characters>
ADMIN_REQUIRE_2FA=on
JWT_SECRET=<64 random hex characters>
```

Do not put real credentials in GitHub, frontend files, screenshots, or chat. The password supplied in the project discussion is shorter than the bootstrap script's 12-character minimum and should not be reused; choose a new, unique password (16+ characters).

Install backend dependencies, then run `npm run create-admin` from the repository root. The command creates the account only when the email is not already registered; it refuses to promote an existing ordinary account or overwrite an existing admin password. After successful creation, remove `ADMIN_PASSWORD` from the hosting environment and redeploy.

Sign in through the normal PresetHub login using the configured email and password. Complete email verification/OTP and configure authenticator-based 2FA. The secret admin page is served only at `https://your-domain/<ADMIN_PATH>` when the browser has a valid admin session cookie, the account has an allowed admin role, and (when enabled) MFA is configured. Predictable `/admin`, `/admin/`, and `/admin.html` paths return 404. The admin API independently checks authentication, role permissions, optional IP allowlisting, and MFA.

## Adding another admin

1. The person first registers a normal PresetHub account and verifies their email.
2. The Super Admin opens Admin → Users and locates that exact account.
3. Use the Admin Roles section to assign the minimum required role (`operations`, `finance`, `marketing`, or `support`). Reserve `super` for the owner only.
4. Require the new admin to enable authenticator 2FA before access.

To revoke admin access, set the user's admin role to `none`; to terminate their sessions, use Force Logout. Role changes should be performed only by a Super Admin.

## Important

- `.env.example` is documentation only. Configure real values in the private `.env` or host environment; never commit `.env`.
- Keep `ADMIN_PATH` secret and at least 20 characters. Changing it changes the admin URL.
- `ADMIN_IP_ALLOWLIST` is optional; set it only if the admin has a stable IP and proxy trust is configured correctly.
- Never expose passwords, OTPs, password hashes, reset tokens, payment secrets, or session tokens in admin tables.
