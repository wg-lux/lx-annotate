"""Synthetic sentinels without patient inputs or downloads."""

from __future__ import annotations

import json
import subprocess
from contextlib import ExitStack, contextmanager
from fractions import Fraction
from importlib.resources import files
from time import perf_counter

import numpy as np
import pymupdf
import pytest
import yaml
from lx_anonymizer._native import native

from lx_annotate.hub.hub_export_payloads import (
    _check_report_channels,
    require_report_inspection_size,
)


def _pipe(args, data):
    return subprocess.run(
        args, input=data, capture_output=True, check=True, timeout=30
    ).stdout


@contextmanager
def _synthetic_files(root, suffix, data):
    from endoreg_db.utils.file_operations import atomic_create_file, safe_unlink_file

    with ExitStack() as cleanup:
        source = atomic_create_file(
            destination=root / f"source.{suffix}", content=[data]
        )
        output = root / f"processed.{suffix}"
        cleanup.callback(safe_unlink_file, source)
        cleanup.callback(safe_unlink_file, output)
        yield source, output


def _probe(data):
    args = (
        "ffprobe -v error -show_streams -show_format -show_frames "
        "-show_entries frame=pts_time,media_type -of json -"
    )
    return json.loads(_pipe(args.split(), data))


def _decode_gray(data, shape):
    decode = (
        "ffmpeg -v error -i - -threads 1 -fps_mode passthrough "
        "-f rawvideo -pix_fmt gray -"
    )
    return np.frombuffer(_pipe(decode.split(), data), dtype=np.uint8).reshape(shape)


@pytest.mark.parametrize("mode", ["preserve_dimensions", "crop"])
def test_olympus_mask(mode):
    profile = json.loads(
        files("lx_anonymizer").joinpath("devices/olympus_cv_1500.json").read_text()
    )["fields"]
    processors = yaml.safe_load(
        files("endoreg_db").joinpath("data/endoscopy_processor/data.yaml").read_text()
    )
    (fields,) = [
        p["fields"] for p in processors if p["fields"]["name"] == profile["name"]
    ]
    geometry = tuple("endoscope_image_" + key for key in ("x", "y", "width", "height"))
    config = (*geometry, "image_width", "image_height")
    assert (
        tuple(profile[k] for k in config)
        == tuple(fields[k] for k in config)
        == (550, 0, 1350, 1080, 1920, 1080)
    )
    region, error = native.video_resolve_mask_region(
        tuple(fields[k] for k in config), [], (1920, 1080)
    )
    assert region and not error
    frames = np.zeros((3, 1080, 1920), dtype=np.uint8)
    frames[:, :, 550:1900] = np.array([56, 112, 168], dtype=np.uint8)[:, None, None]
    boxes = {
        (d[k], d[k[:-1] + "y"], d[k[:-1] + "width"], d[k[:-1] + "height"])
        for d in (fields, profile)
        for k in d
        if k.endswith("_x") and k not in geometry
    }
    assert len(boxes) == 9
    for x, y, w, h in boxes:
        assert 0 <= x < x + w <= 550 and 0 <= y < y + h <= 1080
        frames[:, y : y + h, x : x + w] = 255
    frames[1, 200:220, 800:840] = 255  # unconfigured, one-frame in-image leak
    generate = (
        "ffmpeg -v error -f rawvideo -pix_fmt gray -s 1920x1080 -r 10 -i - "
        " -f lavfi -i sine=duration=0.4 -vf setpts=if(eq(N\\,2)\\,3\\,N) "
        "-fps_mode passthrough -metadata title=SYNTHETIC_ID -threads 1 "
        "-c:v ffv1 -c:a pcm_s16le -f matroska -"
    )
    source = _pipe(generate.split(), frames.tobytes())
    before = _probe(source)
    assert len(before["streams"]) == 2 and "SYNTHETIC_ID" in str(before)
    args = native.video_mask_streaming_argv(
        "/dev/stdin",
        native.video_mask_filter(region, mode),
        ["-threads", "1", "-c:v", "ffv1", "-f", "matroska"],
        "/dev/stdout",
    )
    start = perf_counter()
    output = _pipe(args, source)
    elapsed = perf_counter() - start
    after = _probe(output)
    (stream,) = after["streams"]
    assert stream["codec_type"] == "video" and not stream["disposition"]["attached_pic"]
    assert "SYNTHETIC_ID" not in str(after)
    for probe in (before, after):
        assert [
            float(f["pts_time"]) for f in probe["frames"] if f["media_type"] == "video"
        ] == [0, 0.1, 0.3]
    decoded = _decode_gray(output, (3, 1080, -1))
    if mode == "preserve_dimensions":
        assert decoded.shape == frames.shape
        assert not decoded[:, :, :550].any() and not decoded[:, :, 1900:].any()
        decoded = decoded[:, :, 550:1900]
    expected = frames[:, :, 550:1900]
    assert decoded.shape == expected.shape
    errors = np.count_nonzero(decoded != expected)
    leak = int(np.any(decoded[1, 200:220, 250:290] == 255))
    print(
        mode,
        dict(
            mask_fps=round(3 / elapsed, 2),
            configured_boxes=len(boxes),
            retained_pixel_errors=errors,
            unexpected_markers_remaining=leak,
        ),
    )

    assert errors == 0 and leak == 1


def test_reject_empty_device_geometry():
    region, error = native.video_resolve_mask_region((0,) * 6, [], (1920, 1080))
    assert region is None and error


@pytest.mark.video
def test_exhaustive_frame_cleaner_masks_identifier_strip(tmp_path, monkeypatch):
    import cv2
    from lx_anonymizer import FrameCleaner
    from lx_anonymizer.config import settings

    monkeypatch.setattr(settings, "OCR_MODEL_ORDER", ("tesserocr",))
    monkeypatch.setattr(settings, "OLLAMA_OCR_ENABLED", False)
    monkeypatch.setattr(settings, "SPACY_AUTO_DOWNLOAD", False)
    frames = np.zeros((3, 144, 320), dtype=np.uint8)
    for i, frame in enumerate(frames):
        cv2.putText(frame, f"ID{i}", (8, 60), cv2.FONT_HERSHEY_SIMPLEX, 1, 255, 2)
        frame[:, 96:] = 60 * (i + 1)
    encode = (
        "ffmpeg -v error -f rawvideo -pix_fmt gray -s 320x144 -r 3 -i - "
        "-threads 1 -c:v mpeg4 -metadata title=SYNTHETIC_ID "
        "-movflags frag_keyframe+empty_moov -f mp4 -"
    )
    source = _pipe(encode.split(), frames.tobytes())
    assert "SYNTHETIC_ID" in str(_probe(source))
    assert (_decode_gray(source, frames.shape)[:, :, :96].max(axis=(1, 2)) > 240).all()
    with _synthetic_files(tmp_path, "mp4", source) as (video, output):
        _, metadata = FrameCleaner(
            use_llm=False, quality_profile="exhaustive"
        ).clean_video(
            video_path=video,
            output_path=output,
            source_frame_rate=Fraction(3),
            endoscope_image_roi=dict(
                x=96, y=0, width=224, height=144, image_width=320, image_height=144
            ),
            endoscope_data_roi_nested=None,
        )
        assert metadata["metadata_analysis"]["inspected_frame_numbers"] == [0, 1, 2]
        assert metadata["metadata_analysis"]["complete"]
        cleaned = output.read_bytes()
        assert "SYNTHETIC_ID" not in str(_probe(cleaned))
        decoded = _decode_gray(cleaned, frames.shape)
        assert decoded[:, :, :96].max() < 10
        np.testing.assert_allclose(decoded[:, :, 96:], frames[:, :, 96:], atol=5)


def test_pdf_size_limit():
    require_report_inspection_size(64 * 1024**2)
    for size in (0, 64 * 1024**2 + 1):
        with pytest.raises(ValueError, match="size limits"):
            require_report_inspection_size(size)


@pytest.mark.parametrize(
    "channel",
    ["author", "xml", "attachment", "annotation", "hidden", "thumbnail", "broken"],
)
def test_pdf_channels(channel):
    with pymupdf.open() as doc:
        doc.new_page().insert_text((50, 50), "KEEP")
        page = doc.new_page()
        page.insert_text((50, 50), "KEEP")
        _check_report_channels(doc.tobytes())
        if channel == "author":
            doc.set_metadata({"author": "SYNTHETIC_ID"})
        elif channel == "xml":
            doc.set_xml_metadata("<id>SYNTHETIC_ID</id>")
        elif channel == "attachment":
            doc.embfile_add("SYNTHETIC_ID", b"private")
        elif channel == "annotation":
            page.add_text_annot((100, 100), "SYNTHETIC_ID")
        elif channel == "hidden":
            page.insert_text((100, 100), "SYNTHETIC_ID", render_mode=3)
        elif channel == "thumbnail":
            doc.xref_set_key(page.xref, "Thumb", "<<>>")
        data = doc.tobytes() if channel != "broken" else b"SYNTHETIC_ID"
    with pytest.raises(ValueError, match="privacy inspection") as exc:
        _check_report_channels(data)
    assert "SYNTHETIC_ID" not in str(exc.value)


@pytest.mark.parametrize("rotation", [0, 90, 180, 270])
def test_pdf_ocr_and_redaction(rotation, tmp_path):
    from lx_anonymizer.anonymization.anonymizer import Anonymizer
    from lx_anonymizer.ocr.ocr import tesseract_full_image_ocr
    from PIL import Image

    def contains_marker(document):
        marker = b"SECRET".hex().encode()
        return any(
            marker in (document.xref_stream(i) or b"").lower()
            for i in range(1, document.xref_length())
        )

    with pymupdf.open() as doc:
        page = doc.new_page(width=400, height=200)
        page.insert_text((30, 60), "SECRET", fontsize=24)
        page.insert_text((30, 140), "KEEP", fontsize=24)
        page.set_cropbox(pymupdf.Rect(10, 10, 390, 190))
        page.set_rotation(rotation)
        start = perf_counter()
        if rotation == 0:
            pix = page.get_pixmap(matrix=pymupdf.Matrix(2, 2))
            image = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
            _, words = tesseract_full_image_ocr(image)
            # Convert doubled OCR pixels to the anonymizer's native page raster.
            regions = [
                tuple((pymupdf.Rect(box) * pymupdf.Matrix(0.5, 0.5)).irect)
                for word, box in words
                if word == "SECRET"
            ]
        else:
            # Supply ground truth for the separate geometry regression.
            rect = page.search_for("SECRET")[0] * page.rotation_matrix
            regions = [tuple(rect.irect)]
        assert contains_marker(doc)
        original = doc.tobytes()
    with _synthetic_files(tmp_path, "pdf", original) as (source, output):
        assert Anonymizer().create_anonymized_pdf_from_rois(
            str(source), {0: regions}, str(output)
        ) == str(output)
        elapsed = perf_counter() - start
        result = output.read_bytes()
    with pymupdf.open(stream=result, filetype="pdf") as out:
        text = out[0].get_text()
        print(
            dict(
                rotation=rotation,
                redaction_seconds=round(elapsed, 3),
                missed=int("SECRET" in text),
                false_positive=int("KEEP" not in text),
            )
        )
        assert "SECRET" not in text and "KEEP" in text
        assert out[0].rotation == rotation
        point = pymupdf.Point(40, 40) * out[0].rotation_matrix
        assert out[0].get_pixmap().pixel(int(point.x), int(point.y)) == (0, 0, 0)
        _check_report_channels(result)
        assert not contains_marker(out), "Redacted text survived in a PDF stream"


@pytest.mark.parametrize(
    "reason", ["model_failure", "missing", "unordered", "fallback"]
)
def test_failed_video_evidence(reason):
    from endoreg_db.import_files.processing.video_processing.video_anonymization import (
        _validate_model_evidence,
    )

    evidence = {
        "model_execution": {
            "configured_mask_fallback": reason == "fallback",
            "reprocessing_required": False,
        },
        "metadata_analysis": {
            "total_frames": 2,
            "inspected_frame_numbers": [1, 0] if reason == "unordered" else [0, 1],
            "complete": reason != "model_failure",
            "mode": "exhaustive",
            "cap_reason": "model_failure" if reason == "model_failure" else None,
            "elapsed_seconds": 1.0,
            "maximum_seconds": 2.0,
        },
    }
    if reason == "missing":
        del evidence["model_execution"]
    with pytest.raises(
        (ValueError, RuntimeError), match="model evidence|requires reprocessing"
    ):
        _validate_model_evidence(evidence)


def test_local_ocr_region_benchmark():
    """Score the real local detector, including missed short IDs and overmasking."""
    from lx_anonymizer.anonymization.anonymizer import Anonymizer
    from lx_anonymizer.ocr.ocr import tesseract_full_image_ocr
    from PIL import Image

    targets = ("12.03.1980", "Fallnummer: 123456", "42")
    controls = ("Befund", "8 mm", "7")
    engine = Anonymizer()
    with pymupdf.open() as doc:
        page = doc.new_page()
        for i, token in enumerate(targets + controls):
            page.insert_text((60, 80 + i * 120), token, fontsize=24)
        pix = page.get_pixmap(matrix=pymupdf.Matrix(2, 2))
        image = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        start = perf_counter()
        _, words = tesseract_full_image_ocr(image)
        regions = engine.sensitive_cropper.detect_sensitive_regions(image, words)
        engine._apply_pdf_redactions(doc, [image], {0: regions})
        elapsed = perf_counter() - start
        # Count partial disclosure and partial loss by source line.
        lines = [
            page.get_text(
                clip=pymupdf.Rect(0, 40 + i * 120, 595, 100 + i * 120)
            ).strip()
            for i in range(len(targets + controls))
        ]
        misses = sum(bool(line) for line in lines[: len(targets)])
        losses = sum(
            line != token
            for line, token in zip(lines[len(targets) :], controls, strict=True)
        )
        print(
            dict(
                local_seconds=round(elapsed, 3),
                fn=misses,
                positive=len(targets),
                fp=losses,
                negative=len(controls),
                corrections=misses + losses,
            )
        )
        assert not lines[0], "Date left in synthetic report"
        assert misses <= 1 and losses <= 2
