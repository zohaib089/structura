#!/usr/bin/env python3
"""Run a command and report wall time and peak RSS of the process tree.

GNU time is not installed on every machine; this reports the same numbers as `/usr/bin/time -v`
(elapsed wall clock, user and system CPU, and "Maximum resident set size" from wait4's ru_maxrss).
ru_maxrss is the largest RSS of the biggest process in the waited-for tree, so it covers Node's worker threads
(they share the main process) but not a separately spawned child that is larger than its parent.

Usage: measure.py [--label name] -- command [args...]
"""
import os
import resource
import sys
import time


def main() -> int:
    argv = sys.argv[1:]
    label = ''
    if argv[:1] == ['--label']:
        label = argv[1]
        argv = argv[2:]
    if argv[:1] == ['--']:
        argv = argv[1:]
    if not argv:
        print('usage: measure.py [--label name] -- command [args...]', file=sys.stderr)
        return 2
    started = time.monotonic()
    pid = os.fork()
    if pid == 0:
        os.execvp(argv[0], argv)
    _, status, usage = os.wait4(pid, 0)
    wall = time.monotonic() - started
    code = os.waitstatus_to_exitcode(status)
    print(
        f'MEASURE label={label} exit={code} wall_s={wall:.2f} user_s={usage.ru_utime:.2f} sys_s={usage.ru_stime:.2f} '
        f'max_rss_mib={usage.ru_maxrss / 1024:.0f}',
        file=sys.stderr,
    )
    return code


if __name__ == '__main__':
    sys.exit(main())
