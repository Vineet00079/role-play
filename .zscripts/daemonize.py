#!/usr/bin/env python3
"""Double-fork daemon launcher — survives parent shell exit."""
import os
import sys
import subprocess
import time

WORK_DIR = "/home/z/my-project"
LOG_FILE = "/home/z/my-project/dev.log"
PID_FILE = "/home/z/my-project/.zscripts/dev.pid"
CMD = ["bun", "next", "dev", "-p", "3000"]


def daemonize():
    # First fork
    pid = os.fork()
    if pid > 0:
        sys.exit(0)
    os.setsid()
    # Second fork
    pid = os.fork()
    if pid > 0:
        sys.exit(0)
    # Redirect stdio
    sys.stdout.flush()
    sys.stderr.flush()
    with open(os.devnull, "r") as f:
        os.dup2(f.fileno(), 0)
    log_fd = os.open(LOG_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)
    os.dup2(log_fd, 1)
    os.dup2(log_fd, 2)
    os.chdir(WORK_DIR)
    os.execvp(CMD[0], CMD)


if __name__ == "__main__":
    daemonize()
