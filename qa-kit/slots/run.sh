#!/bin/bash
# Usage: run.sh <command...>  Runs one heavy command (browser, build, benchmark) in one of 2 shared slots,
# once at least 1.5 GB of memory is free. Prints how long it waited.
d=$(dirname "$0"); s=$SECONDS
while :; do
  for i in 1 2; do
    exec 9>"$d/$i.lock"
    if flock -n 9; then
      if [ "$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)" -ge 1500 ]; then
        echo "slot $i after $((SECONDS-s))s" >&2; exec nice -n 5 "$@"
      fi
      flock -u 9
    fi
  done
  if [ $((SECONDS-s)) -ge 540 ]; then echo "no slot in 9 minutes, try again" >&2; exit 75; fi
  sleep 5
done
