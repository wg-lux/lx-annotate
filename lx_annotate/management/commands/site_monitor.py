"""Fixed operations for the LuxNix SSH wrapper. No media or identity output."""

import json
from argparse import ArgumentParser

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.base_user import AbstractBaseUser
from django.core.exceptions import MultipleObjectsReturned, ObjectDoesNotExist
from django.core.management.base import BaseCommand, CommandError
from django.db.models import Count, Q
from endoreg_db.models import NetworkNode
from rest_framework.exceptions import PermissionDenied

from lx_annotate.hub.hub_export_jobs import (
    get_active_site_nodes,
    queue_all_eligible_videos_for_hub_upload,
    require_normal_sender_target_hub,
)
from lx_annotate.hub.hub_export_worker import (
    hub_transfer_url,
    resolve_hub_transport_config,
    resolve_outbound_node_secret,
)
from lx_annotate.models import OutboundHubTransferJob as Job
from lx_annotate.monitoring.service import site_resources
from lx_annotate.permissions import lifecycle_center_ids, lifecycle_permitted


class Command(BaseCommand):
    help = (
        "Report site capacity or explicitly queue eligible videos for verified offload."
    )
    requires_system_checks = []

    def add_arguments(self, parser: ArgumentParser) -> None:
        parser.add_argument("action", choices=["status", "offload"])
        parser.add_argument("--operator", required=True)

    def handle(self, *args, **options):
        # The installed wrapper binds this to the authenticated sudo caller.
        actor = (
            get_user_model()
            .objects.filter(username=options["operator"], is_active=True)
            .first()
        )
        if not actor or not lifecycle_permitted(actor, "hub-export-overview", "GET"):
            raise CommandError("Site monitoring access denied.")
        try:
            centers = lifecycle_center_ids(actor)
        except PermissionDenied as exc:
            raise CommandError("No authorized center.") from exc
        jobs = Job.objects.filter(resource_kind=Job.ResourceKind.VIDEO)
        if centers is not None:
            jobs = jobs.filter(source_center_id__in=centers)
        try:
            target, center_id = offload_target(actor, centers)
        except CommandError as exc:
            if options["action"] == "offload":
                raise
            blocked = str(exc)
        else:
            blocked = None
            if options["action"] == "offload":
                result = queue_all_eligible_videos_for_hub_upload(
                    target_node=target,
                    marked_by=actor,
                    allowed_center_ids=frozenset({center_id}),
                    retain_local_processed_media=False,
                )
                return result.model_dump_json(exclude={"target_node_key"})
        counts = jobs.aggregate(
            active=Count(
                "pk",
                filter=Q(
                    local_status__in=[
                        Job.LocalStatus.QUEUED,
                        Job.LocalStatus.REGISTERING,
                        Job.LocalStatus.AWAITING_MEDIA,
                        Job.LocalStatus.UPLOADING,
                    ]
                ),
            ),
            failed=Count("pk", filter=Q(local_status=Job.LocalStatus.FAILED)),
            pending_cleanup=Count(
                "pk",
                filter=Q(
                    local_cleanup_status__in=[
                        Job.LocalCleanupStatus.ELIGIBLE,
                        Job.LocalCleanupStatus.CLEANING,
                    ]
                ),
            ),
            cleaned=Count(
                "pk", filter=Q(local_cleanup_status=Job.LocalCleanupStatus.CLEANED)
            ),
        )
        return json.dumps(
            {
                "checks": [c.model_dump(mode="json") for c in site_resources()],
                "jobs": counts,
                "blocked": blocked,
            }
        )


def offload_target(
    actor: AbstractBaseUser, centers: frozenset[int] | None
) -> tuple[NetworkNode, int]:
    if not lifecycle_permitted(actor, "hub-export-offload-eligible-videos", "POST"):
        raise CommandError("Hub export write permission required.")
    if settings.ENDOREG_DEPLOYMENT_ROLE != "site_node":
        raise CommandError("Only a sending site can offload.")
    if "reap-verified-local-processed-videos" not in settings.CELERY_BEAT_SCHEDULE:
        raise CommandError("Verified cleanup is not scheduled on this host.")
    try:
        source = get_active_site_nodes().get()
        target = require_normal_sender_target_hub()
        hub_transfer_url(target)
        if not resolve_hub_transport_config().cert:
            raise ValueError("Missing client identity")
        resolve_outbound_node_secret(source_node_key=source.node_key)
    except (ValueError, OSError, ObjectDoesNotExist, MultipleObjectsReturned) as exc:
        raise CommandError("Check sender, hub and mTLS configuration.") from exc
    center = source.owning_center
    if center is None or (centers is not None and center.pk not in centers):
        raise CommandError("Sender center access required.")
    return target, center.pk
