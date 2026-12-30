import { randomBytes, scryptSync } from 'node:crypto';
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class Auth1800000000002 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    const digest = process.env.ADMIN_PASSWORD_SHA256;
    if (!digest || !/^[a-f0-9]{64}$/i.test(digest)) {
      throw new Error(
        'ADMIN_PASSWORD_SHA256 must contain the initial password digest',
      );
    }
    // Import an existing installation without handling the original password.
    // Only the salted, memory-hard verifier goes into the new users table.
    const salt = randomBytes(16);
    const verifier = scryptSync(digest.toLowerCase(), salt, 64);

    await runner.query(`
      CREATE TABLE users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        login text UNIQUE NOT NULL,
        password_salt bytea NOT NULL,
        password_hash bytea NOT NULL,
        active boolean NOT NULL DEFAULT true
      );
      CREATE TABLE roles (
        code text PRIMARY KEY,
        active boolean NOT NULL DEFAULT true
      );
      CREATE TABLE permissions (
        code text PRIMARY KEY,
        active boolean NOT NULL DEFAULT true
      );
      CREATE TABLE user_roles (
        user_id uuid REFERENCES users(id) ON DELETE CASCADE,
        role_code text REFERENCES roles(code) ON DELETE CASCADE,
        PRIMARY KEY (user_id, role_code)
      );
      CREATE INDEX user_roles_role_idx ON user_roles(role_code);
      CREATE TABLE role_permissions (
        role_code text REFERENCES roles(code) ON DELETE CASCADE,
        permission_code text REFERENCES permissions(code) ON DELETE CASCADE,
        PRIMARY KEY (role_code, permission_code)
      );
      CREATE INDEX role_permissions_permission_idx ON role_permissions(permission_code);
      CREATE TABLE auth_sessions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
        rotated_at timestamptz,
        expires_at timestamptz NOT NULL
      );
      CREATE INDEX auth_sessions_expiry_idx ON auth_sessions(expires_at);
      CREATE INDEX auth_sessions_user_idx ON auth_sessions(user_id);
      INSERT INTO roles(code) VALUES ('admin');
      INSERT INTO permissions(code) VALUES ('reports.read'), ('sites.write');
      INSERT INTO role_permissions(role_code, permission_code)
        VALUES ('admin','reports.read'), ('admin','sites.write');
    `);
    await runner.query(
      `
      WITH initial_user AS (
        INSERT INTO users(login,password_salt,password_hash)
        VALUES ('admin',$1,$2) RETURNING id
      )
      INSERT INTO user_roles(user_id,role_code) SELECT id,'admin' FROM initial_user
    `,
      [salt, verifier],
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      'DROP TABLE auth_sessions, role_permissions, user_roles, permissions, roles, users',
    );
  }
}
