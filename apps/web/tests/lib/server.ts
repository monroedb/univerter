/** A private serve-build.mjs on its own port (tests that need "offline" to mean the server is really gone). */
import { spawn, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';

const WEB = resolve(import.meta.dirname, '../..');

export async function startServer(port: number): Promise<ChildProcess> {
	const proc = spawn(process.execPath, ['scripts/serve-build.mjs', 'build', '--port', String(port)], { cwd: WEB, stdio: 'ignore' });
	for (let i = 0; i < 100; i++) {
		try {
			if ((await fetch(`http://localhost:${port}/`)).ok) return proc;
		} catch {
			/* not up yet */
		}
		await new Promise((r) => setTimeout(r, 100));
	}
	proc.kill();
	throw new Error(`serve-build did not start on ${port}`);
}

export async function stopServer(proc: ChildProcess): Promise<void> {
	if (proc.exitCode !== null || proc.signalCode !== null) return;
	const exited = new Promise((r) => proc.once('exit', r));
	proc.kill();
	await exited;
}
