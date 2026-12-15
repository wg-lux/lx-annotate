from __future__ import annotations

import os
import subprocess
import time
from datetime import datetime
from pathlib import Path

from pydantic import JsonValue

from .contracts import (
    CheckStatus,
    MonitoringCheck,
    MonitoringConfiguration,
    StorageLocation,
)


def _cpu_ticks() -> tuple[int, int]:
    with Path("/proc/stat").open(encoding="ascii") as stream:
        label, *fields = stream.readline().split()
    if label != "cpu" or len(fields) < 8:
        raise ValueError("Missing aggregate CPU counters")
    # Guest ticks are already included in user/nice. Exclude idle and iowait.
    ticks = list(map(int, fields[:8]))
    return sum(ticks), ticks[3] + ticks[4]


def cpu_check(now: datetime) -> MonitoringCheck:
    total, idle = _cpu_ticks()
    time.sleep(0.1)
    end, idle_end = _cpu_ticks()
    elapsed = end - total
    if elapsed <= 0 or not 0 <= idle_end - idle <= elapsed:
        raise ValueError("Invalid CPU sample")
    busy = round(100 * (elapsed - (idle_end - idle)) / elapsed, 1)
    return MonitoringCheck(
        key="hardware.cpu",
        status="ok",
        observed_at=now,
        summary=f"CPU {busy}% used",
        metadata={"usage_percent": busy},
    )


def gpu_check(now: datetime) -> MonitoringCheck:
    result = subprocess.run(
        [
            "/run/current-system/sw/bin/nvidia-smi",
            "--query-gpu=utilization.gpu",
            "--format=csv,noheader,nounits",
        ],
        capture_output=True,
        timeout=2,
        check=True,
        text=True,
    )
    values = [int(value) for value in result.stdout.splitlines()]
    if not values or len(values) > 64 or any(not 0 <= value <= 100 for value in values):
        raise ValueError("Invalid GPU sample")
    return MonitoringCheck(
        key="hardware.gpu",
        status="ok",
        observed_at=now,
        summary="GPU " + " / ".join(f"{value}%" for value in values) + " used",
        metadata={"usage_percent": [*values]},
    )


def storage_check(
    location: StorageLocation, config: MonitoringConfiguration, now: datetime
) -> MonitoringCheck:
    """Permissions + statvfs only: no write probes or media directory enumeration."""
    exists = location.path.is_dir()
    readable = exists and os.access(
        location.path, os.R_OK | os.X_OK, effective_ids=True
    )
    writable = exists and os.access(
        location.path, os.W_OK | os.X_OK, effective_ids=True
    )
    metadata: dict[str, JsonValue] = {
        "exists": exists,
        "readable": readable,
        "writable": writable,
        "write_required": location.writable,
        "required": location.required,
        "warning_free_percent": config.disk_warning_free_percent,
        "error_free_percent": config.disk_error_free_percent,
        "write_check": "permissions_and_mount_flags",
    }
    status: CheckStatus = "ok"
    summary = "Storage is accessible."
    if exists:
        usage = os.statvfs(location.path)
        writable = writable and not bool(usage.f_flag & os.ST_RDONLY)
        metadata["writable"] = writable
        free = usage.f_bavail * usage.f_frsize
        total = usage.f_blocks * usage.f_frsize
        percent = 100 * free / total if total else 0
        metadata.update(
            free_bytes=free, total_bytes=total, free_percent=round(percent, 2)
        )
        if percent <= config.disk_error_free_percent:
            status, summary = "error", "Disk free space is below the safety threshold."
        elif percent <= config.disk_warning_free_percent:
            status, summary = (
                "warning",
                "Disk free space is approaching the safety threshold.",
            )
        if total:
            summary += (
                f" {free / 2**30:.1f} of {total / 2**30:.1f} GiB free ({percent:.1f}%)."
            )
    if not exists or not readable or (location.writable and not writable):
        status = "error" if location.required else "warning"
        summary = (
            "Required storage access is unavailable."
            if location.required
            else "Optional storage access is unavailable."
        )
    return MonitoringCheck(
        key=f"storage.{location.key}",
        status=status,
        summary=summary,
        observed_at=now,
        metadata=metadata,
    )


def read_systemd(
    executable: Path, units: list[str], timeout: int = 3
) -> dict[str, dict[str, str]]:
    result = subprocess.run(
        [
            str(executable),
            "--no-pager",
            "show",
            "--property=Id,LoadState,ActiveState,SubState,Result",
            "--",
            *units,
        ],
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
        env={"PATH": "/usr/bin:/bin", "LC_ALL": "C", "SYSTEMD_COLORS": "0"},
    )
    if result.returncode != 0 or len(result.stdout) > 65536:
        raise RuntimeError("Service observations unavailable")
    observations: dict[str, dict[str, str]] = {}
    for block in result.stdout.strip().split("\n\n"):
        fields = dict(line.split("=", 1) for line in block.splitlines() if "=" in line)
        if fields.get("Id") in units:
            observations[fields["Id"]] = fields
    return observations


def service_checks(
    config: MonitoringConfiguration, now: datetime
) -> list[MonitoringCheck]:
    if not config.services:
        return [
            MonitoringCheck(
                key="services.configuration",
                status="unknown",
                summary="Expected services have not been declared.",
                observed_at=now,
            )
        ]
    observed = (
        read_systemd(
            config.systemctl_path,
            [s.unit for s in config.services],
            config.systemctl_timeout_seconds,
        )
        if config.systemctl_path
        else {}
    )
    results: list[MonitoringCheck] = []
    status: CheckStatus
    for service in config.services:
        state = observed.get(service.unit)
        if state is None:
            status, summary = "unknown", "Service state could not be observed."
        elif (
            state.get("LoadState") == "loaded"
            and state.get("ActiveState") == "inactive"
            and not service.expected_active
        ):
            status, summary = "ok", "Service is available for on-demand activation."
        elif state.get("LoadState") != "loaded" or state.get("ActiveState") not in {
            "active",
            "reloading",
        }:
            status = "error" if service.required else "warning"
            summary = "Expected service is not running."
        else:
            status, summary = "ok", "Service is running."
        # Only fixed systemd state vocabulary reaches the API; never journal text.
        allowed = {
            "loaded",
            "not-found",
            "masked",
            "active",
            "inactive",
            "failed",
            "activating",
            "deactivating",
            "reloading",
            "running",
            "exited",
            "dead",
            "waiting",
            "listening",
            "success",
            "exit-code",
            "signal",
            "timeout",
            "watchdog",
            "start-limit-hit",
            "resources",
            "core-dump",
        }
        metadata = {
            key: value if value in allowed else "unknown"
            for key, value in (state or {}).items()
            if key in {"LoadState", "ActiveState", "SubState", "Result"}
        }
        metadata["unit"] = service.unit
        results.append(
            MonitoringCheck(
                key=f"services.{service.key}",
                status=status,
                summary=summary,
                observed_at=now,
                metadata={
                    **metadata,
                    "required": service.required,
                    "expected_active": service.expected_active,
                },
            )
        )
    return results


def _traffic() -> dict[bytes, tuple[int, int]]:
    counters = {}
    for line in Path("/proc/net/dev").read_bytes().splitlines()[2:]:
        device, _, data = line.strip().rpartition(b":")
        if device == b"lo":
            continue
        fields = data.split()
        if len(fields) < 16:
            raise ValueError("Incomplete interface counters")
        counters[device] = (int(fields[0]), int(fields[8]))
    return counters


def network_check(now: datetime) -> MonitoringCheck:
    before = _traffic()
    start = time.monotonic()
    time.sleep(0.25)
    after = _traffic()
    elapsed = time.monotonic() - start
    if not after or before.keys() != after.keys():
        raise ValueError("No stable network sample")
    rates = []
    for index in (0, 1):
        deltas = [after[key][index] - before[key][index] for key in after]
        if min(deltas) < 0:
            raise ValueError("Counter reset")
        rates.append(round(sum(deltas) / elapsed / 1024, 1))
    return MonitoringCheck(
        key="hardware.network",
        status="ok",
        observed_at=now,
        summary=f"↓ {rates[0]} KiB/s received · ↑ {rates[1]} KiB/s sent",
        metadata={"rx_kib_s": rates[0], "tx_kib_s": rates[1]},
    )


def _process_ticks() -> dict[tuple[int, int], tuple[str, int]]:
    samples = {}
    for path in Path("/proc").glob("[0-9]*/stat"):
        try:
            # comm can contain spaces and parentheses. Never publish arbitrary names.
            raw, _, tail = path.read_bytes().rpartition(b")")
            name = raw.partition(b"(")[2]
            fields = tail.split()  # Starts at field 3 (state).
            identity = (int(path.parent.name), int(fields[19]))
            label = (
                name.decode("ascii")
                if name
                in {
                    b"python",
                    b"python3",
                    b"ffmpeg",
                    b"celery",
                    b"postgres",
                    b"gunicorn",
                    b"nginx",
                    b"redis-server",
                    b"uvicorn",
                }
                else "other"
            )
            samples[identity] = label, int(fields[11]) + int(fields[12])
        except (OSError, ValueError, IndexError):
            continue  # Exited or inaccessible to the service account.
    return samples


def process_check(now: datetime) -> MonitoringCheck:
    before = _process_ticks()
    start = time.monotonic()
    time.sleep(0.5)
    after = _process_ticks()
    ticks = (time.monotonic() - start) * os.sysconf("SC_CLK_TCK")
    common = before.keys() & after.keys()
    if not common or ticks <= 0:
        raise ValueError("No comparable processes")
    top = sorted(
        (
            (
                round(100 * (after[key][1] - before[key][1]) / ticks, 1),
                key[0],
                after[key][0],
            )
            for key in common
        ),
        reverse=True,
    )[:5]
    rows = [f"{name} (PID {pid}) {cpu}%" for cpu, pid, name in top if cpu >= 50]
    return MonitoringCheck(
        key="hardware.high_cpu_processes",
        status="ok",
        observed_at=now,
        summary=" · ".join(rows) or "No visible process used ≥50% of one core.",
        metadata={"threshold_percent": 50, "sampled_processes": len(common)},
    )
