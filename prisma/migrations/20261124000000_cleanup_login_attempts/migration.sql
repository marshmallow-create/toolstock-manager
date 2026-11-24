-- Anonymous login attempts are limited in memory. Keep recent password-change attempts only.
WITH password_change_keys AS MATERIALIZED (
 SELECT encode(sha256(convert_to('password-change:' || id::text, 'UTF8')), 'hex') AS key
 FROM users
)
DELETE FROM login_attempts AS attempt
WHERE attempt.started_at <= CURRENT_TIMESTAMP - INTERVAL '15 minutes'
 OR NOT EXISTS (
  SELECT 1 FROM password_change_keys WHERE password_change_keys.key = attempt.key
 );
