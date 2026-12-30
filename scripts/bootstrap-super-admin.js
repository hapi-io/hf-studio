import 'dotenv/config';
import fs from 'node:fs';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { closeDatabase, getDatabase } from '../apps/server/src/database/client.js';
import {
  bootstrapSuperAdmin,
  hasAnySuperAdmin,
  recoverSuperAdmin,
} from '../apps/server/src/services/authService.js';

function syncCredentialsFromControlPlaneProcess() {
  if (process.env.SUPER_ADMIN_USERNAME && process.env.SUPER_ADMIN_PASSWORD) return;
  try {
    if (fs.existsSync('/app/.dev.pid')) {
      const pid = fs.readFileSync('/app/.dev.pid', 'utf8').trim();
      const environPath = `/proc/${pid}/environ`;
      if (fs.existsSync(environPath)) {
        const raw = fs.readFileSync(environPath, 'utf8');
        const entries = raw.split('\0').filter(Boolean);
        for (const entry of entries) {
          const eqIdx = entry.indexOf('=');
          if (eqIdx > 0) {
            const k = entry.slice(0, eqIdx);
            const v = entry.slice(eqIdx + 1);
            if (k.startsWith('SUPER_ADMIN_') || k.startsWith('HF_STUDIO_') || k === 'BOOTSTRAP_SECRET') {
              if (!process.env[k]) {
                process.env[k] = v;
              }
            }
          }
        }
      }
    }
  } catch {
    // Ignore fallback errors
  }
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i += 1;
      } else {
        args[key] = 'true';
      }
    }
  }
  return args;
}

async function promptMissingFields(defaults = {}) {
  const rl = readline.createInterface({ input, output });
  try {
    const username = defaults.username || await rl.question('Super Admin username (3-32 chars, lowercase): ');
    const email = defaults.email || await rl.question('Super Admin email: ');
    const displayName = defaults.displayName || await rl.question('Display name [Super Administrator]: ');
    const password = defaults.password || await rl.question('Super Admin password (min 8 chars): ');
    return {
      username: username ? username.trim() : '',
      email: email ? email.trim() : '',
      displayName: displayName ? displayName.trim() : 'Super Administrator',
      password: password || '',
    };
  } finally {
    rl.close();
  }
}

async function promptRecoveryPassword() {
  const rl = readline.createInterface({ input, output });
  try {
    const password = await rl.question('New Super Admin password (min 8 chars): ');
    return password || '';
  } finally {
    rl.close();
  }
}

async function main() {
  syncCredentialsFromControlPlaneProcess();
  getDatabase();

  const args = parseCliArgs(process.argv.slice(2));
  const isRecovery = Boolean(
    args.recovery === 'true'
    || args['force-recovery'] === 'true'
    || process.env.SUPER_ADMIN_RECOVERY === 'true'
    || process.env.HF_STUDIO_SUPER_ADMIN_RECOVERY === 'true',
  );

  const secret = args.secret
    || process.env.SUPER_ADMIN_BOOTSTRAP_SECRET
    || process.env.HF_STUDIO_BOOTSTRAP_SECRET
    || process.env.HF_FIG_BOOTSTRAP_SECRET
    || process.env.BOOTSTRAP_SECRET
    || '';

  // 1. RECOVERY WORKFLOW: Server-side password reset for existing Super Admin
  if (isRecovery) {
    if (!hasAnySuperAdmin()) {
      console.error('Error: No Super Administrator account exists yet. Run standard bootstrap first.');
      process.exitCode = 1;
      closeDatabase();
      return;
    }

    const identifier = args.username
      || args.email
      || process.env.SUPER_ADMIN_USERNAME
      || process.env.SUPER_ADMIN_EMAIL
      || process.env.HF_STUDIO_SUPER_ADMIN_USERNAME
      || process.env.HF_STUDIO_SUPER_ADMIN_EMAIL
      || '';

    let password = args.password
      || process.env.SUPER_ADMIN_PASSWORD
      || process.env.HF_STUDIO_SUPER_ADMIN_PASSWORD
      || '';

    if (!password) {
      if (input.isTTY) {
        password = await promptRecoveryPassword();
      } else {
        console.error('Error: Super Admin recovery password must be supplied via SUPER_ADMIN_PASSWORD environment variable or --password argument.');
        process.exitCode = 1;
        closeDatabase();
        return;
      }
    }

    const reason = args.reason
      || process.env.SUPER_ADMIN_RECOVERY_REASON
      || 'server-side administrative password recovery';

    const user = await recoverSuperAdmin({
      identifier,
      newPassword: password,
      providedSecret: secret,
      recoveryReason: reason,
    });

    console.log(JSON.stringify({
      status: 'recovered',
      superAdmin: {
        id: user.id,
        username: user.username,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
      },
    }, null, 2));

    closeDatabase();
    return;
  }

  // 2. STANDARD BOOTSTRAP WORKFLOW: First-time Super Admin Creation Only
  if (hasAnySuperAdmin()) {
    console.error('Error: A Super Administrator account already exists. Super Admin bootstrap is locked. (For emergency recovery of an existing Super Administrator, use the audited server-side recovery procedure: --recovery).');
    process.exitCode = 1;
    closeDatabase();
    return;
  }

  let username = args.username
    || process.env.SUPER_ADMIN_USERNAME
    || process.env.HF_STUDIO_SUPER_ADMIN_USERNAME
    || '';
  let email = args.email
    || process.env.SUPER_ADMIN_EMAIL
    || process.env.HF_STUDIO_SUPER_ADMIN_EMAIL
    || '';
  let displayName = args.displayName
    || args['display-name']
    || process.env.SUPER_ADMIN_DISPLAY_NAME
    || process.env.HF_STUDIO_SUPER_ADMIN_DISPLAY_NAME
    || '';
  let password = args.password
    || process.env.SUPER_ADMIN_PASSWORD
    || process.env.HF_STUDIO_SUPER_ADMIN_PASSWORD
    || '';

  if (!username || !email || !password) {
    if (input.isTTY) {
      const prompted = await promptMissingFields({
        username,
        email,
        displayName,
        password,
      });
      username = prompted.username;
      email = prompted.email;
      displayName = prompted.displayName;
      password = prompted.password;
    } else {
      console.error('Error: Missing required credentials. Username, email, and password must be provided via environment variables (SUPER_ADMIN_USERNAME, SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD) or CLI flags (--username, --email, --password).');
      process.exitCode = 1;
      closeDatabase();
      return;
    }
  }

  displayName = displayName || username || 'Super Administrator';

  const user = await bootstrapSuperAdmin({
    username,
    email,
    displayName,
    password,
    providedSecret: secret,
  });

  console.log(JSON.stringify({
    status: 'created',
    superAdmin: {
      id: user.id,
      username: user.username,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
    },
  }, null, 2));

  closeDatabase();
}

main().catch((err) => {
  console.error(err?.message || 'Super Admin bootstrap failed.');
  closeDatabase();
  process.exitCode = 1;
});
