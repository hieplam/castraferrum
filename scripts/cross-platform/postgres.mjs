// Starts a throwaway Postgres for the tests on a hosted runner (.github/workflows/cross-platform.yml): 127.0.0.1, LOOPS_PG_PORT, the
// user `loops` with no password check, and the databases of compose.yml. `initdb`, `pg_ctl` and `psql` come from PATH.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const temp = process.env.RUNNER_TEMP;
const port = process.env.LOOPS_PG_PORT;
if (!temp || !port) throw new Error('postgres.mjs is for a GitHub-hosted runner: it needs RUNNER_TEMP and LOOPS_PG_PORT');
const data = join(temp, 'postgres');
const log = join(temp, 'postgres.log');
const run = (file, ...args) => {
  console.log(`> ${file} ${args.join(' ')}`);
  execFileSync(file, args, { stdio: ['ignore', 'inherit', 'inherit'] });
};

// ICU sorts text the same way on every system, close to the en_US.utf8 of the image of compose.yml.
run('initdb', '-D', data, '-U', 'loops', '--auth=trust', '--encoding=UTF8', '--locale=C', '--locale-provider=icu', '--icu-locale=en-US');
// No Unix socket: its default folder does not exist on Windows.
run('pg_ctl', 'start', '-w', '-D', data, '-l', log, '-o', `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=`);
const psql = (db, ...args) => run('psql', '-h', '127.0.0.1', '-p', port, '-U', 'loops', '-d', db, '-v', 'ON_ERROR_STOP=1', ...args);
psql('postgres', '-c', 'CREATE DATABASE loops');
psql('loops', '-f', fileURLToPath(new URL('../../pg-init/01-loops-test.sql', import.meta.url)));
