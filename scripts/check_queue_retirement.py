"""Take one conservative Redis and Celery snapshot before retiring frame extraction."""

from __future__ import annotations

import argparse
import sys
import warnings

from celery.exceptions import DuplicateNodenameWarning
from kombu.transport.redis import Channel

QUEUE = "frame_extraction"
TASK = "endoreg_db.frame_extraction_request"


def _pending(channel: Channel) -> bool:
    ready = channel._size(QUEUE)  # Kombu sums all configured priority buckets.
    client = channel.client
    unacked = client.hlen(channel.unacked_key)
    index = client.zcard(channel.unacked_index_key)
    print(f"ready={ready} broker_unacked={unacked} broker_unacked_index={index}")
    return bool(ready or unacked or index)


def check(workers: set[str]) -> int:
    from lx_annotate.celery import app

    # Receiving inspection replies must never restore expired work reservations.
    with app.connection_for_read(
        transport_options={"ack_emulation": False}
    ) as connection:
        connection.ensure_connection(max_retries=0)
        channel = connection.default_channel
        if not isinstance(channel, Channel) or channel.ack_emulation:
            raise ValueError("Unsupported inspection transport")
        inspector = app.control.inspect(connection=connection, timeout=3)
        if _pending(channel):
            return 1
        with warnings.catch_warnings():
            warnings.simplefilter("error", DuplicateNodenameWarning)
            for command in ("active_queues", "active", "reserved", "scheduled"):
                replies = getattr(inspector, command)()
                if not replies or set(replies) != workers:
                    return 2
                for entries in replies.values():
                    if not isinstance(entries, list):
                        return 2
                    for entry in entries:
                        if command == "active_queues":
                            if entry["name"] == QUEUE:
                                print("Legacy consumer present")
                                return 1
                        else:
                            task = entry["request"] if command == "scheduled" else entry
                            if (
                                task["name"] == TASK
                                or task["delivery_info"]["routing_key"] == QUEUE
                            ):
                                print("Legacy work present")
                                return 1
        # A producer may have enqueued more work while workers replied.
        return int(_pending(channel))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workers", nargs="+", help="Complete expected worker nodenames")
    try:
        status = check(set(parser.parse_args().workers))
    except Exception:  # Operator boundary. Broker errors can contain credentials.
        status = 2
    if status == 2:
        print("Incomplete worker or broker visibility", file=sys.stderr)
    return status


if __name__ == "__main__":
    sys.exit(main())
