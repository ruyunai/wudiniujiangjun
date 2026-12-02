import crypto from 'node:crypto';
import { get, run } from '../src/db.js';
import { hashPassword } from '../src/lib/crypto.js';
import { nowIso } from '../src/lib/http.js';

const username = process.argv[2] || 'admin';
const user = get("SELECT * FROM users WHERE role = 'admin' AND LOWER(username) = LOWER(?)", username);
if (!user) {
  console.error(`没有找到管理员账号：${username}`);
  process.exit(1);
}
const password = crypto.randomBytes(9).toString('base64url');
run('UPDATE users SET password_hash = ?, updated_at = ? WHERE user_id = ?', hashPassword(password), nowIso(), user.user_id);
run('UPDATE auth_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', nowIso(), user.user_id);
console.log(`管理员 ${user.username} 的新密码：${password}`);
console.log('该密码只显示这一次，所有旧的登录状态已经失效。');
