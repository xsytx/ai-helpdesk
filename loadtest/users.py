"""Writes SQL for the load test's students: loadtest001..N@sdu.edu.kz, verified,
all with the same password (PBKDF2-SHA256, 100,000 rounds, as internal/auth).

    python loadtest/users.py 200 > loadtest/results/users.sql
    docker exec -i sdu_ai_helpdesk-db-1 psql -U campus_forum -d campus_forum < loadtest/results/users.sql

Only for a local or test database. loadtest/cleanup.sql removes them and what they wrote.
"""
import base64
import hashlib
import os
import sys

PASSWORD = "LoadTest-2026!"

n = int(sys.argv[1]) if len(sys.argv) > 1 else 200
salt = os.urandom(16)
key = hashlib.pbkdf2_hmac("sha256", PASSWORD.encode(), salt, 100_000, 32)
h, s = base64.b64encode(key).decode(), base64.b64encode(salt).decode()
print("BEGIN;")
for i in range(1, n + 1):
    email = f"loadtest{i:03d}@sdu.edu.kz"
    print(
        "INSERT INTO users (email, password_hash, salt, display_name, role, email_verified_at) "
        f"VALUES ('{email}', '{h}', '{s}', 'Load Test {i:03d}', 'user', now()) "
        "ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, salt = EXCLUDED.salt;"
    )
print("COMMIT;")
