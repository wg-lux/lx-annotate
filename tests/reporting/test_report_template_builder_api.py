from __future__ import annotations

import json

from django.test import Client, override_settings
from django.urls import resolve


@override_settings(
    ROOT_URLCONF="lx_annotate.urls",
    ALLOWED_HOSTS=["testserver", "localhost", "127.0.0.1"],
)
def test_template_catalog_uses_host_mount_without_changing_active_bundle(
    packaged_registry,
):
    from lx_dtypes.terminology.terminology_schemas import ReportTemplateCatalogResponse

    client = Client()
    bundles_url = "/dtypes-api/terminology/bundles"
    before = client.get(bundles_url, secure=True).json()
    response = client.get(
        "/dtypes-api/terminology/report-templates",
        {"examination": "colonoscopy"},
        secure=True,
    )
    assert response.status_code == 200, response.content.decode()
    catalog = ReportTemplateCatalogResponse.model_validate(response.json())
    assert catalog.revision == before["revision"]
    assert {(bundle.module_name, bundle.version) for bundle in catalog.bundles} == {
        (bundle["module_name"], bundle["version"]) for bundle in before["bundles"]
    }
    templates = [
        template for bundle in catalog.bundles for template in bundle.templates
    ]
    assert templates, "The packaged catalog must provide a usable colonoscopy template."
    assert all(template.examination == "colonoscopy" for template in templates)
    assert client.get(bundles_url, secure=True).json() == before


@override_settings(
    ROOT_URLCONF="lx_annotate.urls",
    ALLOWED_HOSTS=["testserver", "localhost", "127.0.0.1"],
)
def test_report_template_builder_rejects_invalid_findings_sections(
    packaged_registry,
):
    match = resolve("/dtypes-api/report-templates/builder/templates")
    assert "lx_dtypes_api" in match.namespaces

    client = Client()
    response = client.post(
        "/dtypes-api/report-templates/builder/templates",
        data=json.dumps(
            {
                "module_name": "report_template_examples",
                "file_name": "broken_template",
                "template_name": "broken_template",
                "examination": "colonoscopy",
                "sections": [
                    {
                        "section_type": "findings",
                        "name": "observations",
                        "description": "",
                        "findings": [],
                    },
                ],
            },
        ),
        content_type="application/json",
        secure=True,
    )

    assert response.status_code == 422, response.content.decode()
