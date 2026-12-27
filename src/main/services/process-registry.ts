import { spawn, type ChildProcess } from 'node:child_process';

export class ProcessRegistry {
  private readonly active = new Set<ChildProcess>();

  track(proc: ChildProcess): ChildProcess {
    this.active.add(proc);
    const cleanup = () => {
      this.active.delete(proc);
    };
    proc.once('close', cleanup);
    proc.once('exit', cleanup);
    proc.once('error', cleanup);
    return proc;
  }

  getActiveCount(): number {
    return this.active.size;
  }

  killProcess(proc: ChildProcess): void {
    const pid = proc.pid;
    if (!pid) return;

    if (process.platform === 'win32') {
      try {
        const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
        killer.unref();
      } catch {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    } else {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  }

  killAll(): void {
    for (const proc of Array.from(this.active)) {
      this.killProcess(proc);
    }
    this.active.clear();
  }
}
