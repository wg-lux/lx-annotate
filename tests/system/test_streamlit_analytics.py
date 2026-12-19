from __future__ import annotations

import json

import pyarrow as pa
import pytest
from asgiref.sync import async_to_sync
from streamlit.testing.v1 import AppTest


def render(function, data, **app_options):
    app = AppTest.from_string(
        f"import streamlit as st\nfrom lx_annotate.analytics import {function}\n"
        f"{function}(st.session_state.report)",
        **app_options,
    )
    app.session_state.report = data
    app.run()
    assert not app.exception
    return app


def test_comparison_page_weights_only_measured_pairs_and_separates_ai():
    def peer(name, intersection, union):
        return dict(
            practitioner=name,
            intersection=intersection,
            union=union,
            shared=3,
            agreeing=1,
            agreement=33,
            overlap=None,
            missing=0,
        )

    data = dict(
        practitioner="alice",
        page=2,
        pages=3,
        count=6,
        total=50,
        results=[
            dict(
                video=2,
                conflicts=1,
                unmapped=[],
                unavailable=["missing_mapping"],
                annotations=[
                    peer("bob", 0.1, 0.4),
                    peer("carol", 0.9, 1.6),
                    peer("dave", None, None),
                ],
                predictions=[peer("run", 0, 2)],
                findings=[],
            )
        ],
    )
    app = render("comparisons", data)
    assert [m.value for m in app.metric] == ["50", "50.0 %", "0.0 %"]
    assert "(100)" in app.get("progress")[0].proto.text
    assert "Keine Label-zu-Befund-Zuordnung vorhanden." in [t.value for t in app.text]
    data["results"][0]["annotations"] = [peer("bob", None, None)]
    assert render("comparisons", data).metric[1].value == "Nicht auswertbar"


def test_dashboard_selected_study_summary():
    assert "Ausgewählte Studie" not in [
        h.value for h in render("dashboard", {}).subheader
    ]
    report = {"selectedStudy": "Follow-up"}
    assert (
        render("dashboard", report).caption[0].value
        == "Studienergebnisse werden geladen …"
    )
    assert render("dashboard", {**report, "studyResult": None}).warning
    result = dict(
        datasetExaminationCount=7,
        evaluatedExaminationCount=5,
        missingRecordCount=2,
        endpointCount=1,
        endpoints=[
            dict(
                analysis="Outcome",
                group="A",
                endpoint="Follow-up",
                numerator=0,
                denominator=0,
                rate=None,
            )
        ],
    )
    app = render("dashboard", {**report, "studyResult": result})
    assert [m.value for m in app.metric] == ["7", "5", "2"]
    assert app.dataframe[0].value["Anteil"].isna().all()
    assert app.dataframe[0].value["Auswertbar"].tolist() == [0]


def test_study_preserves_missing_rates_and_drafts():
    endpoint = dict(
        group="A",
        endpoint="Follow-up",
        numerator=0,
        denominator=0,
        rate=None,
        negative=0,
        missing=2,
        ineligible=0,
        eligibilityUnknown=0,
        conflicting=0,
    )
    analysis = dict(
        analysisName="Follow-up",
        module="study",
        version="1",
        totalUnits=4,
        includedUnits=3,
        excludedUnits=1,
        inclusionUnknown=0,
        unassignedUnits=0,
        ambiguousUnits=0,
        packageMismatchRecordCount=1,
        endpoints=[endpoint, {**endpoint, "group": "B", "denominator": 1, "rate": 0}],
    )
    report = dict(
        datasetExaminationCount=3,
        evaluatedExaminationCount=2,
        missingRecordCount=1,
        datasetVideoCount=0,
        missingExaminationVideoCount=0,
        conflictingPatientVideoCount=0,
        skippedAnalyses=[
            dict(analysisName="Draft", unresolvedRequirements=["Define outcome"])
        ],
        analyses=[analysis],
    )
    app = render("study", report)
    rates = app.dataframe[0].value["Anteil"]
    assert rates.isna().tolist() == [True, False]
    assert rates[1] == 0
    assert app.dataframe[0].proto.placeholder == "Nicht bestimmbar"
    assert app.metric[-1].value == "1"
    assert "Define outcome" in app.text[0].value


def test_study_diagram_switches_between_reported_rates_outcomes_and_inclusion():
    endpoint = dict(
        group="A",
        endpoint="Baseline",
        rate=None,
        denominator=0,
        numerator=0,
        negative=0,
        missing=2,
        ineligible=1,
        eligibilityUnknown=0,
        conflicting=1,
    )
    analysis = dict(
        endpoints=[
            endpoint,
            {
                **endpoint,
                "endpoint": "Follow-up",
                "denominator": 2,
                "negative": 2,
                "rate": 0,
                "missing": 0,
            },
        ],
        includedUnits=4,
        excludedUnits=2,
        inclusionUnknown=1,
        unassignedUnits=3,
        ambiguousUnits=1,
    )
    # Cold chart imports can exceed AppTest's three seconds on busy pytest workers.
    app = render("study_diagram", analysis, default_timeout=15)

    def chart_data():
        assert not app.exception
        (chart,) = app.get("vega_lite_chart")
        proto = chart.proto
        arrow = proto.datasets[0].data if proto.datasets else proto.data
        return pa.ipc.open_stream(arrow.data).read_all().to_pandas()

    rates = chart_data()["Anteil"]
    assert rates.isna().tolist() == [True, False]
    assert rates[1] == 0
    app.selectbox[0].select("Ergebnisverteilung je Endpunkt").run()
    assert chart_data().set_index("Ergebnis").loc["Fehlend", "Einheiten"] == 2
    app.selectbox[1].select("Follow-up").run()
    assert chart_data().set_index("Ergebnis")["Einheiten"].to_dict() == {
        "Positiv": 0,
        "Negativ": 2,
        "Fehlend": 0,
        "Nicht geeignet": 1,
        "Eignung unbekannt": 0,
        "Widersprüchlich": 1,
    }
    app.selectbox[0].select("Einschluss und Gruppenzuordnung").run()
    assert chart_data().set_index("Zuordnung")["Einheiten"].to_dict() == {
        "Eingeschlossen": 4,
        "Ausgeschlossen": 2,
        "Einschluss unbekannt": 1,
        "Ohne Gruppe": 3,
        "Mehrdeutige Gruppe": 1,
    }
    app.session_state.report = {**analysis, "endpoints": []}
    app.run()
    assert not app.exception
    assert app.selectbox[0].options == ["Einschluss und Gruppenzuordnung"]


def test_group_selection_keeps_missing_axes_out_of_scatter():
    labels = [dict(name="Margin", source="endpoint")]
    points = [
        dict(
            group=g,
            values=[dict(name="x", value=1), dict(name="y", value=y)],
            labels=[],
        )
        for g, y in (("A", 2), ("B", None))
    ]
    rates = [
        dict(
            group=g,
            label="Margin",
            rate=None,
            low=None,
            high=None,
            positive=0,
            negative=0,
            unknown=1,
        )
        for g in ["A", "B"]
    ]
    app = render(
        "plots",
        dict(
            labels=labels,
            variables=["x", "y"],
            points=points,
            rates=rates,
            independent=False,
            total=3,
            omitted=1,
            confidence=0.95,
        ),
    )
    assert "1 Punkte · 1 ohne Achsenwerte" in app.caption[-1].value
    assert len(app.get("vega_lite_chart")) == 2
    app.selectbox[1].select("B").run()
    assert not app.exception
    assert app.dataframe[0].value["Gruppe"].tolist() == ["B"]
    assert "Keine vollständigen" in app.info[-1].value


@pytest.mark.parametrize("categorical", [True, False])
def test_estimates_show_reported_intervals_and_denominators(categorical):
    common = dict(name="Group comparison", observations=10, alpha=0.05)
    if categorical:
        result = dict(
            **common,
            method="fisher_exact",
            endpoint="Outcome",
            excluded=3,
            design="cohort",
            p=0.001,
            statistic=None,
            rows=["A", "B"],
            columns=["positive", "negative"],
            table=[[1, 2], [3, 4]],
            estimates=[
                dict(
                    term="risk_ratio",
                    value=0.5,
                    low=0.1,
                    high=1.1,
                    interval="katz_log",
                    note="",
                )
            ],
        )
    else:
        result = dict(
            **common,
            method="welch_t_test",
            missingObservations=3,
            degreesOfFreedom=8,
            rSquared=None,
            groupCounts=[dict(group="A", count=5), dict(group="B", count=5)],
            estimates=[
                dict(
                    term="A-B",
                    estimate=2,
                    standardError=1,
                    statistic=2,
                    pValue=0.08,
                    confidenceLow=-1,
                    confidenceHigh=5,
                )
            ],
        )
    app = AppTest.from_string(
        "import streamlit as st\nfrom lx_annotate.analytics import estimates\n"
        "estimates(*st.session_state.args)"
    )
    app.session_state.args = (result, categorical)
    app.run()
    assert not app.exception
    assert app.dataframe[-1].value["Untergrenze"][0] == (0.1 if categorical else -1)
    spec = json.loads(app.get("vega_lite_chart")[0].proto.spec)
    assert spec["layer"][-1]["encoding"]["x"]["datum"] == int(categorical)
    if categorical:
        assert app.dataframe[0].value.loc["B", "negative"] == 4


@pytest.mark.django_db(transaction=True)
def test_analytics_session_and_websocket_origin(client, django_user_model, settings):
    from lx_annotate.asgi import _authenticated

    settings.ALLOWED_HOSTS = ["testserver"]
    settings.SECURE_SSL_REDIRECT = False
    check = async_to_sync(_authenticated)
    scope = {
        "type": "http",
        "path": "/analytics/",
        "headers": [(b"host", b"testserver")],
    }
    assert not check(scope)
    client.force_login(
        django_user_model.objects.create_user(username="analytics-review")
    )
    cookie = client.cookies[settings.SESSION_COOKIE_NAME]
    scope["headers"].append((b"cookie", f"{cookie.key}={cookie.value}".encode()))
    assert check(scope)
    ws = {
        **scope,
        "type": "websocket",
        "headers": [*scope["headers"], (b"origin", b"http://testserver")],
    }
    assert check(ws)  # Daphne can omit the scheme on a WebSocket scope.
    assert not check(
        {**ws, "headers": [*scope["headers"], (b"origin", b"https://other.example")]}
    )
    settings.SECURE_SSL_REDIRECT = True
    assert not check(scope)


def test_wsgi_does_not_reenter_dashboard_from_report_frame():
    from django.urls import Resolver404, resolve

    with pytest.raises(Resolver404):
        resolve("/analytics/")
