-- Security fixes (2026-12-04).
-- A password change or reset logs out every older session: tokens issued
-- before this moment are refused (middleware session check).
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;

-- Staff powers need a proven e-mail: ADMIN_EMAILS gives the role only once
-- the address is verified, so an account someone registered with a staff
-- address it can't read never keeps the role.
UPDATE users SET role = 'user' WHERE role <> 'user' AND email_verified_at IS NULL;
