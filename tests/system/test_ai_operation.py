"""Offline demonstration only. Run directly without Django or external weights."""

from __future__ import annotations

import hashlib
import json
import unittest
from pathlib import Path

import yaml
from endoreg_db.services.datasets.active_learning import (
    select_active_learning_frame_indices_from_candidates,
)
from jsonschema import Draft202012Validator, ValidationError
from lx_dtypes.models.contracts.ai_dataset import (
    AIDataSetActiveLearningCandidateContract as Candidate,
)
from lx_dtypes.models.contracts.ai_dataset import (
    AIDataSetActiveLearningConfigContract as Config,
)
from lx_dtypes.models.contracts.ai_dataset import (
    AIDataSetActiveLearningSelectionContract as Selection,
)
from lx_dtypes.models.contracts.video_frame_annotations import (
    FrameAnnotationBulkItemPayload,
)

ROOT = Path(__file__).resolve().parents[2]
CONTRACT = yaml.safe_load((ROOT / "docs/guides/ai-operation.yml").read_text())
OP = CONTRACT["operation"]
API = json.loads((ROOT / OP["document"]).read_text())
QUERY_SCHEMA = API["components"]["schemas"][OP["query"].split("/")[-1]]
REVIEW = CONTRACT["review"]
QUERY = {"patient_examination_id": 17, "limit": 1}
FRAME = {"video_id": 42, "frame_number": 180, "timestamp": 6.0, "labels": ["polyp"]}
PAGE = {"frames": [FRAME], "labels": ["polyp"], "next_offset": None}
PICK = {"uncertainty": "uncalibrated", "frame_index": 0}
RUN = {"producer": "synthetic-selector", "producer_version": "1", "run_id": "example-1"}


def review_example(query, page, suggestion, *, run=RUN):
    """The caller supplies a trusted synthetic exchange and its untrusted selection."""
    for ref, data in [(OP["query"], query), (OP["response_200_json"], page)]:
        Draft202012Validator({"components": API["components"], "$ref": ref}).validate(
            data
        )
    Draft202012Validator(REVIEW["suggestion_schema"]).validate(suggestion)
    if len(page["frames"]) > query.get(
        "limit", QUERY_SCHEMA["properties"]["limit"]["default"]
    ):
        raise ValueError("Oversized page")
    snapshot = json.dumps([query, page], sort_keys=True, allow_nan=False).encode()
    evidence = {
        "operationId": OP["operationId"],
        "query_and_page_sha256": hashlib.sha256(snapshot).hexdigest(),
        "patient_examination_id": query["patient_examination_id"],
    }
    index = suggestion["frame_index"]
    if index is not None:
        if index >= len(page["frames"]):
            raise ValueError("Missing source frame")
        frame = page["frames"][int(index)]
        evidence.update(
            {key: frame[key] for key in ("video_id", "frame_number", "timestamp")}
        )
    return {
        "status": REVIEW["status"],
        "uncertainty": suggestion["uncertainty"],
        "evidence": evidence,
        "provenance": run,
    }


class OfflineFrameReview(unittest.TestCase):
    def test_binding(self):
        self.assertEqual(
            (CONTRACT["mode"], CONTRACT["effect"]), ("synthetic_only", "read_only")
        )
        self.assertEqual(OP["method"], "GET")
        route = API["paths"][OP["path"]]["get"]
        self.assertEqual(route["operationId"], OP["operationId"])
        params = route["parameters"]
        self.assertEqual(
            {p["name"]: p["schema"] for p in params}, QUERY_SCHEMA["properties"]
        )
        self.assertEqual(
            [p["name"] for p in params if p["required"]], QUERY_SCHEMA["required"]
        )
        response = route["responses"]["200"]["content"]["application/json"]["schema"]
        self.assertEqual(response, {"$ref": OP["response_200_json"]})
        Draft202012Validator.check_schema(REVIEW["suggestion_schema"])

    def test_review(self):
        result = review_example(QUERY, PAGE, PICK)
        self.assertEqual(result["status"], "unverified")
        self.assertEqual(REVIEW["approval"], "clinician_before_clinical_use")
        self.assertEqual(result["uncertainty"], "uncalibrated")
        self.assertEqual(
            set(result["evidence"]),
            set(REVIEW["evidence"] + REVIEW["selected_frame_evidence"]),
        )
        self.assertEqual(set(result["provenance"]), set(REVIEW["provenance"]))
        self.assertEqual(result["evidence"]["frame_number"], 180)
        self.assertEqual(result, review_example(QUERY, PAGE, PICK))
        other = review_example(QUERY, dict(PAGE, labels=[]), PICK)
        key = "query_and_page_sha256"
        self.assertNotEqual(result["evidence"][key], other["evidence"][key])

    def test_abstention(self):
        abstain = {"frame_index": None, "uncertainty": "insufficient_evidence"}
        result = review_example(
            {"patient_examination_id": 17}, dict(PAGE, frames=[]), abstain
        )
        self.assertEqual(set(result["evidence"]), set(REVIEW["evidence"]))
        self.assertEqual(result["uncertainty"], "insufficient_evidence")

    def test_reject_invalid_or_forged_data(self):
        for bad in [
            dict(PICK, status="verified"),
            dict(PICK, producer="human"),
            dict(PICK, uncertainty="certain"),
            {"frame_index": 0},
            dict(PICK, uncertainty="insufficient_evidence"),
            dict(PICK, frame_index=-1),
        ]:
            with self.subTest(bad=bad), self.assertRaises(ValidationError):
                review_example(QUERY, PAGE, bad)
        with self.assertRaises(ValidationError):
            review_example(dict(QUERY, patient_examination_id=0), PAGE, PICK)
        with self.assertRaises(ValidationError):
            review_example(QUERY, dict(PAGE, frames=[dict(FRAME, timestamp=-1)]), PICK)
        with self.assertRaisesRegex(ValueError, "Missing source"):
            review_example(QUERY, PAGE, dict(PICK, frame_index=1))
        with self.assertRaisesRegex(ValueError, "Oversized"):
            review_example(QUERY, dict(PAGE, frames=[FRAME, FRAME]), PICK)


LOOP = CONTRACT["active_learning"]
LABEL_IDS = (11, 12)


def human_targets(rows, frame_id):
    """Only for the synthetic review fixture. Authentication belongs to the server."""
    if len(rows) != len(LABEL_IDS) or any(
        row.frame_id != frame_id
        or row.information_source_name != "manual_annotation"
        or row.model_meta_id is not None
        or not row.annotator
        or "value" not in row.model_fields_set
        for row in rows
    ):
        raise ValueError("Expected explicit human decisions for the selected frame")
    values = {row.label_id: row.value for row in rows}
    if set(values) != set(LABEL_IDS):
        raise ValueError("Incomplete or mismatched labelset")
    return [values[label] for label in LABEL_IDS]


class SyntheticRound(unittest.TestCase):
    def test_contract(self):
        from pkgutil import resolve_name

        for key, model in dict(
            candidate=Candidate,
            config=Config,
            selection=Selection,
            annotation=FrameAnnotationBulkItemPayload,
        ).items():
            self.assertIs(resolve_name(LOOP["contracts"][key]), model)
        self.assertEqual(LOOP["training_source"], "human_only")
        self.assertTrue(LOOP["blind_review"])
        self.assertEqual(LOOP["promotion"], "disabled")
        self.assertEqual(
            (LOOP["dataset_type"], LOOP["ai_model_type"]),
            ("image", "image_multilabel_classification"),
        )

    def test_round(self):
        import numpy as np
        from sklearn.linear_model import LogisticRegression
        from sklearn.multioutput import MultiOutputClassifier

        # Two synthetic pixel intensities per frame. Patients can span videos.
        pixels = np.array(
            [
                [0, 0],
                [0, 1],
                [1, 0],
                [1, 1],
                [0.1, 0.2],
                [0.9, 0.8],
                [0.5, 0.5],
                [0.2, 0.9],
                [0.5, 0.5],
                [0.5, 0.5],
                [0.5, 0.5],
            ]
        )
        patients = (1, 2, 3, 4, 5, 6, 7, 8, 5, 9, 10)
        train_patients = {1, 2, 3, 4, 7, 8, 9, 10}
        run = dict(
            RUN,
            producer="synthetic-logistic",
            run_id="round-1",
            dataset_id=1,
            split_plan_id=2,
            fold=0,
            model_meta_id=3,
            label_ids=LABEL_IDS,
        )
        holdout = {4: [0, 0], 5: [1, 1]}
        self.assertTrue(train_patients.isdisjoint(patients[i] for i in holdout))
        reviewed = {0: [0, 0], 1: [0, 1], 2: [1, 0], 3: [1, 1]}
        processed = set(range(len(pixels))) - {9}
        validated = set(range(len(pixels))) - {10}
        authorized = set(range(len(pixels)))

        def eligible_indices():
            return {
                i
                for i in processed & validated & authorized
                if patients[i] in train_patients
            }

        def pool():
            return sorted(eligible_indices() - reviewed.keys())

        def fit():
            self.assertTrue(reviewed.keys() <= eligible_indices())
            return MultiOutputClassifier(LogisticRegression()).fit(
                pixels[list(reviewed)], list(reviewed.values())
            )

        def probabilities(model, indices):
            return np.column_stack(
                [p[:, 1] for p in model.predict_proba(pixels[indices])]
            )

        model = fit()
        eligible = pool()
        self.assertEqual(eligible, [6, 7])  # Also excludes patient 5's second video.
        candidates = [
            Candidate(
                sample_index=i,
                video_id=42 + i,
                frame_number=180,
                frame_id=100 + i,
                timestamp=6.0,
                probs=probs.tolist(),
                embedding=pixels[i].tolist(),
                quality_score=1.0,
            )
            for i, probs in zip(eligible, probabilities(model, eligible), strict=True)
        ]
        selection = select_active_learning_frame_indices_from_candidates(
            candidates, config=Config.model_validate(LOOP["selection"], strict=True)
        )
        self.assertEqual(selection.selected_frame_ids, [106])
        (selected,) = selection.selected_candidates
        # Keep scores and labels away from the simulated annotator.
        queue = selection.selected_frame_ids.copy()
        self.assertEqual(LOOP["shortlist_status"], "pending_human_review")
        self.assertEqual(len(reviewed), 4)
        frame = dict(FRAME, video_id=48, labels=[])
        evidence = review_example(
            QUERY, dict(PAGE, frames=[frame], labels=[]), PICK, run=run
        )
        self.assertTrue(set(LOOP["round_identity"]) <= evidence["provenance"].keys())
        self.assertEqual(evidence["evidence"]["video_id"], selected.video_id)
        self.assertEqual(evidence["evidence"]["timestamp"], selected.timestamp)
        self.assertEqual(evidence["evidence"]["frame_number"], selected.frame_number)
        rows = [
            FrameAnnotationBulkItemPayload(
                frame_id=queue[0],
                label_id=label,
                information_source_name="manual_annotation",
                annotator="synthetic-reviewer",
                value=value,
            )
            for label, value in [(12, False), (11, True)]
        ]
        for changed in (
            {"model_meta_id": 1},
            {"frame_id": 107},
            {"information_source_name": "prediction"},
            {"label_id": 11},
        ):
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                human_targets([rows[0].model_copy(update=changed), rows[1]], queue[0])

        def submit(decisions):
            if selected.sample_index not in pool() or queue != [selected.frame_id]:
                raise ValueError("Stale selection")
            reviewed[selected.sample_index] = human_targets(decisions, queue[0])
            queue.pop()

        authorized.remove(6)
        with self.assertRaisesRegex(ValueError, "Stale selection"):
            submit(rows)
        authorized.add(6)
        missing = rows[0].model_dump(exclude={"value"})
        with self.assertRaisesRegex(ValueError, "explicit human"):
            submit([FrameAnnotationBulkItemPayload(**missing), rows[1]])
        self.assertEqual(queue, [106])
        self.assertNotIn(6, reviewed)
        submit(rows)
        with self.assertRaisesRegex(ValueError, "Stale selection"):
            submit(rows)
        self.assertEqual(reviewed[6], [True, False])
        self.assertEqual(pool(), [7])
        self.assertFalse(queue)
        retrained = fit()
        self.assertFalse(
            np.array_equal(probabilities(model, [6]), probabilities(retrained, [6]))
        )
        scores = []
        for version in (model, retrained):
            errors = probabilities(version, list(holdout)) - list(holdout.values())
            brier = np.mean(errors**2, axis=0)
            scores.append(brier)
            self.assertEqual(len(brier), len(LABEL_IDS))
            self.assertTrue(np.all((0 <= brier) & (brier <= 1)))
        self.assertFalse(np.allclose(*scores))  # Improvement is never assumed.


if __name__ == "__main__":
    unittest.main()
