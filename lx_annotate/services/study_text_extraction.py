"""Cohort-owned report text extraction, review suggestions and explicit approval.

The saved study definition decides which findings and classification choices
may be suggested. Extraction reads only validated anonymized report text and
stores evidence; findings are created only by an explicit approval.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from uuid import NAMESPACE_URL, UUID, uuid5

from django.contrib.auth.models import User
from django.db import IntegrityError, transaction
from django.db.models import Q, QuerySet
from endoreg_db.models import PatientExamination, PatientFinding, RawPdfFile
from endoreg_db.models.other.study_cohort import StudyCohort
from endoreg_db.models.other.study_report_text_extraction import (
    StudyReportTextExtraction,
)
from endoreg_db.services.reports.finding_extraction import (
    extract_classification_mentions,
    extract_finding_mentions,
)
from endoreg_db.services.reports.text_finding_approval import (
    approve_text_finding,
    report_examination,
)
from lx_dtypes.models.contracts.cohort_definition import CohortFilters
from lx_dtypes.models.contracts.finding_extraction import (
    ClassificationTextRule,
    FindingPresence,
    FindingTextRule,
)
from lx_dtypes.models.contracts.study_metadata import StudyMetadata
from lx_dtypes.models.contracts.study_setup import StudySetupDefinition
from lx_dtypes.models.contracts.study_text_extraction import (
    StudyClassificationSuggestion,
    StudyFindingApprovalRequest,
    StudyFindingSuggestion,
    StudyTextExtractionEvidence,
)
from lx_dtypes.models.interface.KnowledgeBase import KnowledgeBase
from lx_dtypes.packages import load_registered_package

from lx_annotate.services.study_eligibility import apply_study_eligibility

type _Identity = tuple[str, str]


@dataclass(frozen=True, slots=True)
class SavedTextRules:
    definition_sha256: str
    metadata: StudyMetadata

    def identities(self) -> set[_Identity]:
        return {
            (rule.module, rule.version)
            for rule in (
                *self.metadata.text_extraction,
                *self.metadata.classification_text_extraction,
            )
        }

    def finding_rules(self, identity: _Identity) -> dict[str, list[FindingTextRule]]:
        rules: dict[str, list[FindingTextRule]] = {}
        for rule in self.metadata.text_extraction:
            if (rule.module, rule.version) == identity:
                rules.setdefault(rule.finding, []).append(
                    FindingTextRule(presence=rule.presence, pattern=rule.pattern)
                )
        return rules

    def classification_rules(
        self, identity: _Identity
    ) -> dict[str, list[ClassificationTextRule]]:
        rules: dict[str, list[ClassificationTextRule]] = {}
        for rule in self.metadata.classification_text_extraction:
            if (rule.module, rule.version) == identity:
                rules.setdefault(rule.finding, []).append(
                    ClassificationTextRule(
                        classification=rule.classification,
                        choice=rule.choice,
                        pattern=rule.pattern,
                    )
                )
        return rules


@dataclass(frozen=True, slots=True)
class ExtractionSummary:
    definition_sha256: str
    candidate_report_count: int
    extracted_report_count: int
    unchanged_report_count: int
    over_limit_report_count: int


def saved_text_rules(cohort: StudyCohort) -> SavedTextRules:
    """Rules come from the published definition, never from unsaved form state."""
    if not cohort.definition_snapshot:
        raise ValueError("Save the study definition before text extraction.")
    document = StudySetupDefinition.model_validate(cohort.definition_snapshot)
    if len(document.cohorts) != 1:
        raise ValueError("Study definition snapshot must describe one cohort.")
    metadata = document.cohorts[0].study_metadata
    if metadata != StudyMetadata.model_validate(cohort.study_metadata):
        raise ValueError("Save the study definition before text extraction.")
    if not metadata.text_extraction:
        raise ValueError("The study defines no text extraction rules.")
    return SavedTextRules(document.content_sha256, metadata)


def text_extraction_candidates(
    cases: QuerySet[PatientExamination], rules: SavedTextRules
) -> QuerySet[PatientExamination]:
    """Centers and age still apply; finding criteria cannot gate their own evidence."""
    without_findings = rules.metadata.model_copy(update={"inclusion_criteria": []})
    identities = Q(pk__in=[])
    for module, version in rules.identities():
        identities |= Q(knowledge_base_module=module, knowledge_base_version=version)
    return apply_study_eligibility(cases, without_findings).filter(identities)


def candidate_reports(cases: QuerySet[PatientExamination]) -> QuerySet[RawPdfFile]:
    case_ids = cases.values("pk")
    return (
        RawPdfFile.objects.select_related(
            "examination", "anonym_examination_report", "sensitive_meta"
        )
        .filter(state__anonymization_validated=True)
        .filter(
            Q(examination_id__in=case_ids)
            | Q(anonym_examination_report__patient_examination_id__in=case_ids)
        )
        .exclude(Q(anonymized_text__isnull=True) | Q(anonymized_text=""))
        .order_by("pk")
    )


def run_cohort_text_extraction(
    cohort: StudyCohort, cases: QuerySet[PatientExamination], user: User
) -> ExtractionSummary:
    rules = saved_text_rules(cohort)
    scope = text_extraction_candidates(cases, rules)
    reports = candidate_reports(scope)
    limit = CohortFilters.model_validate(cohort.filters).limit
    total = reports.count()
    existing = set(
        StudyReportTextExtraction.objects.filter(
            cohort=cohort, cohort_definition_sha256=rules.definition_sha256
        ).values_list("report_id", flat=True)
    )
    scope_ids = set(scope.values_list("pk", flat=True))
    extracted = unchanged = 0
    for report in reports[:limit]:
        if report.pk in existing:
            unchanged += 1
            continue
        examination = report_examination(report)
        if examination is None or examination.pk not in scope_ids:
            continue
        identity = (
            examination.knowledge_base_module,
            examination.knowledge_base_version,
        )
        text = report.anonymized_text
        mentions = extract_finding_mentions(text, rules.finding_rules(identity))
        evidence = StudyTextExtractionEvidence(
            knowledge_base_module=identity[0],
            knowledge_base_version=identity[1],
            cohort_definition_sha256=rules.definition_sha256,
            mentions=mentions,
            classification_mentions=extract_classification_mentions(
                text, rules.classification_rules(identity), mentions
            ),
        )
        try:
            with transaction.atomic():
                StudyReportTextExtraction.objects.create(
                    cohort=cohort,
                    cohort_definition_sha256=rules.definition_sha256,
                    report=report,
                    patient_examination=examination,
                    evidence=evidence.model_dump(mode="json"),
                    created_by=user,
                )
        except IntegrityError:
            # A concurrent run stored the same immutable evidence first.
            unchanged += 1
            continue
        extracted += 1
    return ExtractionSummary(
        definition_sha256=rules.definition_sha256,
        candidate_report_count=total,
        extracted_report_count=extracted,
        unchanged_report_count=unchanged,
        over_limit_report_count=max(total - limit, 0),
    )


def suggestion_instance(cohort: StudyCohort, report_id: int, finding: str) -> UUID:
    # Independent of the definition digest: refined rules re-confirm one finding
    # instead of creating a duplicate.
    return uuid5(
        NAMESPACE_URL,
        f"study-text-finding:{cohort.definition_uuid}:{report_id}:{finding}",
    )


def _presence(values: set[FindingPresence]) -> FindingPresence:
    if values == {"present"}:
        return "present"
    if values == {"absent"}:
        return "absent"
    return "uncertain"


def _title(item: object, fallback: str) -> str:
    # Missing localization falls back to the stable canonical name only.
    localized = getattr(item, "name_de", None)
    return localized if isinstance(localized, str) and localized.strip() else fallback


def _row_suggestions(
    cohort: StudyCohort, row: StudyReportTextExtraction, knowledge_base: KnowledgeBase
) -> Iterable[StudyFindingSuggestion]:
    evidence = row.validated_evidence()
    text = row.report.anonymized_text or ""
    by_finding: dict[str, tuple[set[FindingPresence], list[str]]] = {}
    for mention in evidence.mentions:
        presences, snippets = by_finding.setdefault(mention.finding, (set(), []))
        presences.add(mention.presence)
        snippets.append(text[mention.start : mention.end])
    choices: dict[str, dict[tuple[str, str], list[str]]] = {}
    for mention in evidence.classification_mentions:
        choices.setdefault(mention.finding, {}).setdefault(
            (mention.classification, mention.choice), []
        ).append(text[mention.start : mention.end])
    for finding, (presences, snippets) in by_finding.items():
        instance = suggestion_instance(cohort, row.report_id, finding)
        yield StudyFindingSuggestion(
            report=row.report_id,
            examination=row.patient_examination_id,
            finding=finding,
            title=_title(knowledge_base.get_finding(finding), finding),
            presence=_presence(presences),
            evidence=list(dict.fromkeys(snippets)),
            classifications=[
                StudyClassificationSuggestion(
                    classification=classification,
                    choice=choice,
                    title=_title(
                        knowledge_base.get_classification_choice(choice), choice
                    ),
                    evidence=list(dict.fromkeys(choice_snippets)),
                )
                for (classification, choice), choice_snippets in sorted(
                    choices.get(finding, {}).items()
                )
            ],
            instance=instance,
            approved=PatientFinding.objects.filter(
                instance_id=instance, is_active=True
            ).exists(),
        )


def cohort_text_suggestions(
    cohort: StudyCohort,
    cases: QuerySet[PatientExamination],
    *,
    report_id: int | None = None,
) -> list[StudyFindingSuggestion]:
    rules = saved_text_rules(cohort)
    rows = (
        StudyReportTextExtraction.objects.filter(
            cohort=cohort,
            cohort_definition_sha256=rules.definition_sha256,
            patient_examination__in=text_extraction_candidates(cases, rules),
        )
        .select_related("report", "patient_examination")
        .order_by("report_id")
    )
    if report_id is not None:
        rows = rows.filter(report_id=report_id)
    packages: dict[_Identity, KnowledgeBase] = {}
    suggestions: list[StudyFindingSuggestion] = []
    for row in rows:
        examination = row.patient_examination
        identity = (
            examination.knowledge_base_module,
            examination.knowledge_base_version,
        )
        if identity not in packages:
            packages[identity] = load_registered_package(
                identity[0], version=identity[1]
            )
        suggestions.extend(_row_suggestions(cohort, row, packages[identity]))
    return suggestions


def approve_cohort_text_suggestion(
    cohort: StudyCohort,
    cases: QuerySet[PatientExamination],
    request: StudyFindingApprovalRequest,
    user: User,
) -> PatientFinding:
    """Recompute the suggestion server-side; the client only selects from it."""
    matches = [
        suggestion
        for suggestion in cohort_text_suggestions(
            cohort, cases, report_id=request.report
        )
        if suggestion.instance == request.instance
    ]
    if len(matches) != 1:
        raise ValueError("Unknown text extraction suggestion.")
    suggestion = matches[0]
    if suggestion.presence != "present":
        raise ValueError("Only findings reported as present can be approved.")
    offered = {
        (item.classification, item.choice) for item in suggestion.classifications
    }
    selected = [(item.classification, item.choice) for item in request.classifications]
    if not set(selected) <= offered or len(selected) != len(set(selected)):
        raise ValueError("Selected classifications were not suggested.")
    return approve_text_finding(
        report=RawPdfFile.objects.get(pk=suggestion.report),
        patient_examination=PatientExamination.objects.get(pk=suggestion.examination),
        finding_name=suggestion.finding,
        instance_id=suggestion.instance,
        classifications=selected,
        user=user,
    )
