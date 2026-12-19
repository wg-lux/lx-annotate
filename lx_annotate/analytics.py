"""Streamlit presentation of the current browser's authorized API results."""

from __future__ import annotations

import pandas as pd
import streamlit as st
from streamlit.components.v2 import component


def metrics(data, labels):
    items = list(labels.items())
    for start in range(0, len(items), 3):
        row = items[start : start + 3]
        for column, (field, label) in zip(st.columns(len(row)), row, strict=True):
            column.metric(label, data[field])


def table(rows, labels: dict[str, str], *, column_config=None):
    if rows:
        st.dataframe(
            pd.DataFrame(rows).loc[:, list(labels)].rename(columns=labels),
            column_config=column_config,
            placeholder="Nicht bestimmbar",
            hide_index=True,
            width="stretch",
        )


def comparisons(result):
    st.subheader("Annotationsvergleiche")
    if result is None:
        st.warning("Annotationsvergleiche konnten nicht geladen werden.")
        return
    total = result["total"]
    targets = (10, 50, 100, 500, 1000)
    milestone = next((n for n in targets if n > total), (total // 1000 + 1) * 1000)
    level = sum(total >= n for n in targets) + max(0, total // 1000 - 1)
    st.text(result["practitioner"])
    st.metric("Annotationen insgesamt", total)
    st.progress(
        total / milestone,
        text=f"Stufe {level} · {milestone - total} bis zum nächsten Ziel ({milestone})",
    )
    with st.expander("Meilensteine"):
        visible = sorted({*targets, milestone, max(1000, milestone - 1000)})
        st.dataframe(
            [
                {
                    "Annotationen": target,
                    "Status": "Erreicht"
                    if target <= total
                    else "Nächstes Ziel"
                    if target == milestone
                    else "Ausstehend",
                }
                for target in visible
            ],
            hide_index=True,
        )
    st.caption(
        f"{result['count']} Videos · Vergleichsseite {result['page']} von {result['pages']}"
    )
    st.caption(
        "Zeitüberlappung = gemeinsame / gesamte positive Label-Zeit. "
        "Fehlende Annotationen sind keine negativen Befunde."
    )
    kinds = {"annotations": "Annotatoren", "predictions": "KI-Vorhersagen"}
    for column, (kind, title) in zip(st.columns(2), kinds.items(), strict=True):
        peers = [
            peer
            for video in result["results"]
            for peer in video[kind]
            if peer["intersection"] is not None
            and peer["union"] is not None
            and peer["union"] > 0
        ]
        union = sum(peer["union"] for peer in peers)
        value = (
            f"{100 * sum(peer['intersection'] for peer in peers) / union:.1f} %"
            if union
            else "Nicht auswertbar"
        )
        column.metric(f"Zeitüberlappung · {title}", value)
        column.caption(f"{len(peers)} auswertbare Paare auf dieser Seite")
    if not result["results"]:
        st.info(
            "Noch keine zugeordneten Annotationen auf zugänglichen Videos vorhanden."
        )
    for video in result["results"]:
        with st.expander(f"Video {video['video']}"):
            if video["conflicts"]:
                st.text(
                    f"{video['conflicts']} widersprüchliche Frame-Label-Zuordnungen ausgeschlossen."
                )
            for kind, title in kinds.items():
                st.markdown(f"**{title}**")
                table(
                    video[kind],
                    {
                        "practitioner": "Annotator / Lauf",
                        "shared": "Gemeinsam bewertet",
                        "agreeing": "Übereinstimmend",
                        "agreement": "Übereinstimmung (%)",
                        "overlap": "Zeitüberlappung (%)",
                        "intersection": "Gemeinsame Zeit (s)",
                        "union": "Gesamtzeit (s)",
                        "missing": "Ohne Zeitnachweis",
                    },
                )
                if not video[kind]:
                    st.caption("Kein Vergleich vorhanden.")
            st.markdown("**Befundvergleich**")
            table(
                video["findings"],
                {
                    "practitioner": "Praktizierende",
                    "kind": "Quelle",
                    "report": "Finalisierter Bericht",
                    "overlap": "Übereinstimmung (%)",
                    "matching": "Gemeinsam",
                    "own": "Nur Referenzkonto",
                    "other": "Nur andere",
                },
            )
            if not video["findings"]:
                st.caption("Kein auswertbarer Befundvergleich vorhanden.")
            if video["unmapped"]:
                st.text("Labels ohne Befundzuordnung: " + ", ".join(video["unmapped"]))
            for reason in video["unavailable"]:
                st.text(
                    REASONS.get(reason, "Ein Teil des Vergleichs ist nicht auswertbar.")
                )


REASONS = {
    "prediction_missing_label": "KI-Segmente ohne Label wurden ausgeschlossen.",
    "no_mapped_positive_findings": "Keine eigenen positiven Befunde mit Label-Zuordnung.",
    "peer_without_mapped_positive_findings": "Annotator ohne zuordenbare positive Befunde.",
    "missing_examination": "Keine Untersuchung zugeordnet.",
    "missing_terminology": "Keine versionierte Terminologie vorhanden.",
    "missing_mapping": "Keine Label-zu-Befund-Zuordnung vorhanden.",
    "report_missing_attribution_or_snapshot": "Bericht ohne Finalisierung oder historischen Befundstand.",
    "report_terminology_mismatch": "Bericht mit abweichender Terminologie ausgeschlossen.",
}


def dashboard(report):
    st.title("Annotationsübersicht")
    if report.get("selectedStudy"):
        st.subheader("Ausgewählte Studie")
        st.text(report["selectedStudy"])
        if "studyResult" not in report:
            st.caption("Studienergebnisse werden geladen …")
        elif report["studyResult"] is None:
            st.warning("Die gespeicherte Studie konnte nicht ausgewertet werden.")
        else:
            result = report["studyResult"]
            metrics(result, STUDY_COVERAGE)
            if result["endpoints"]:
                st.caption(
                    f"Endpunkte nach Gruppe · {len(result['endpoints'])} von {result['endpointCount']} Ergebnissen"
                )
                table(
                    result["endpoints"],
                    {"analysis": "Analyse", **ENDPOINT_SUMMARY_LABELS},
                    column_config={
                        "Anteil": st.column_config.NumberColumn(format="percent")
                    },
                )
            else:
                st.caption("Keine Endpunktergebnisse vorhanden.")
    activity, operations = st.tabs(["Annotationen und Vergleiche", "Betriebszustand"])
    with activity:
        if "comparisons" in report:
            comparisons(report["comparisons"])
        else:
            st.caption("Annotationsvergleiche werden geladen …")
    with operations:
        operational_state(report)


def operational_state(report):
    data = report.get("cohort")
    st.subheader("Aktuelle Studienkohorte")
    if "cohort" not in report:
        st.caption("Kohorte wird geladen …")
    elif data is None:
        st.warning("Kohortenstatus ist derzeit nicht verfügbar.")
    else:
        metrics(
            data,
            {
                "caseCount": "Fälle",
                "patientCount": "Patienten",
                "reportCount": "Befunde",
                "videoCount": "Videos",
            },
        )
    datasets, hub = report.get("datasets"), report.get("hub")
    left, right = st.columns(2)
    with left:
        st.subheader("Datensätze")
        if "datasets" not in report:
            st.caption("Datensätze werden geladen …")
        elif datasets is None:
            st.warning("Datensatzstatus ist derzeit nicht verfügbar.")
        else:
            st.text(
                f"{len(datasets)} Datensätze · {sum(d['isActive'] for d in datasets)} aktiv"
            )
            table(
                datasets,
                {"label": "Datensatz", "datasetType": "Typ", "isActive": "Aktiv"},
            )
    with right:
        st.subheader("Hub-Zustand")
        if "hub" not in report:
            st.caption("Hub-Zustand wird geladen …")
        elif hub is None:
            st.warning("Hub-Zustand ist derzeit nicht verfügbar.")
        else:
            st.metric("Status", "Betriebsbereit" if hub["ready"] else "Nicht bereit")
            transport = "mTLS" if hub["transport"]["requireMtls"] else "TLS"
            st.text(
                f"{transport} · Quellknoten: {hub['sourceNodeKey'] or 'nicht konfiguriert'}"
            )
            st.text(f"Aktive Hubs: {sum(node['active'] for node in hub['hubNodes'])}")
            table(
                hub["hubNodes"],
                {"displayName": "Hub", "httpsConfigured": "HTTPS", "active": "Aktiv"},
            )


def intervals(rows, label, value, low, high, reference=None):
    """Plot the supplied estimates and only the intervals reported by the evaluator."""
    if not rows:
        return
    y = {"field": label, "type": "nominal", "title": None}

    def x(field):
        return {"field": field, "type": "quantitative", "title": "Schätzer"}

    layers = [
        {
            "mark": "rule",
            "transform": [
                {"filter": {"field": low, "valid": True}},
                {"filter": {"field": high, "valid": True}},
            ],
            "encoding": {"y": y, "x": x(low), "x2": {"field": high}},
        },
        {
            "mark": {"type": "point", "filled": True},
            "encoding": {"y": y, "x": x(value)},
        },
    ]
    if reference is not None:
        layers.append(
            {
                "mark": {"type": "rule", "strokeDash": [4, 4]},
                "encoding": {"x": {"datum": reference}},
            }
        )
    st.vega_lite_chart(pd.DataFrame(rows), {"layer": layers}, width="stretch")


def plots(data):
    st.subheader("Datensatz nach Labels")
    if not data["labels"]:
        st.info("Keine Labels für diese Auswertung konfiguriert.")
        return
    label = st.selectbox(
        "Label und Quelle",
        data["labels"],
        format_func=lambda item: f"{item['name']} · {item['source']}",
    )["name"]
    groups = sorted({r["group"] for r in data["rates"]})
    group = st.selectbox(
        "Gruppe",
        [None, *groups],
        format_func=lambda g: "Alle Gruppen" if g is None else g,
    )
    rows = [
        r
        for r in data["rates"]
        if r["label"] == label and (group is None or r["group"] == group)
    ]
    st.caption(
        f"Positive unter positiv oder negativ bewerteten Einheiten · {100 * data['confidence']:g} %-Wilson-Intervalle"
    )
    st.caption("Einheit: Indexbefund. Annotationen sind der Untersuchung zugeordnet.")
    if not data["independent"]:
        st.info("Mehrere Einheiten pro Patient. Nur deskriptive Anteile.")
    intervals(rows, "group", "rate", "low", "high")
    table(
        rows,
        {
            "group": "Gruppe",
            "rate": "Anteil",
            "low": "Untergrenze",
            "high": "Obergrenze",
            "positive": "Positiv",
            "negative": "Negativ",
            "unknown": "Unbekannt",
        },
    )
    variables = data["variables"]
    if len(variables) < 2:
        st.caption("Das Streudiagramm benötigt zwei numerische Variablen.")
        return
    left, right = st.columns(2)
    x = left.selectbox("X-Achse", variables)
    y = right.selectbox("Y-Achse", variables, index=1)
    points = []
    missing = 0
    for point in data["points"]:
        if group is not None and point["group"] != group:
            continue
        values = {v["name"]: v["value"] for v in point["values"]}
        if values.get(x) is None or values.get(y) is None:
            missing += 1
            continue
        states = {v["name"]: v["state"] for v in point["labels"]}
        points.append(
            {"X": values[x], "Y": values[y], "Status": states.get(label, "missing")}
        )
    st.caption(
        f"{len(points)} Punkte · {missing} ohne Achsenwerte · {data['total']} eingeschlossen · "
        f"{data['omitted']} wegen des Punktlimits ausgelassen (keine Zufallsstichprobe)."
    )
    if points:
        st.scatter_chart(
            pd.DataFrame(points), x="X", y="Y", x_label=x, y_label=y, color="Status"
        )
    else:
        st.info("Keine vollständigen numerischen Werte für diese Auswahl.")


def estimates(result, categorical):
    st.text(f"{result['name']} · {result['method']}")
    st.caption(
        f"{result['observations']} vollständig · Konfidenzniveau {100 * (1 - result['alpha']):g} %"
    )
    rows = result["estimates"]
    if categorical:
        st.text(
            f"Endpunkt: {result['endpoint']} · Ausgeschlossen: {result['excluded']}"
        )
        if result["design"]:
            st.text(result["design"])
        if result["p"] is not None:
            st.text(f"Zweiseitiger, unadjustierter p-Wert: {result['p']}")
        if result["statistic"] is not None:
            st.text(f"χ² = {result['statistic']} · Freiheitsgrade: {result['df']}")
        if result["method"] == "diagnostic_accuracy":
            st.caption(
                "Referenzstandard und Indextest stammen aus derselben Einheit. "
                "Prädiktive Werte hängen von der untersuchten Population ab."
            )
        else:
            st.caption(
                "Gruppe 1 relativ zu Gruppe 2. Keine Korrektur für Mehrfachtests, Confounder oder Nullzellen."
            )
        st.dataframe(
            pd.DataFrame(
                result["table"], index=result["rows"], columns=result["columns"]
            )
        )
        intervals(
            rows,
            "term",
            "value",
            "low",
            "high",
            0 if result["method"] == "diagnostic_accuracy" else 1,
        )
        table(
            rows,
            {
                "term": "Term",
                "value": "Schätzer",
                "low": "Untergrenze",
                "high": "Obergrenze",
                "interval": "Intervall",
                "note": "Hinweis",
            },
        )
    else:
        st.text(
            f"{result['missingObservations']} fehlend · Freiheitsgrade: {result['degreesOfFreedom']}"
        )
        if result["rSquared"] is not None:
            st.text(f"R² = {result['rSquared']}")
        st.caption("Zweiseitige, unadjustierte p-Werte.")
        table(result["groupCounts"], {"group": "Gruppe", "count": "Anzahl"})
        intervals(rows, "term", "estimate", "confidenceLow", "confidenceHigh", 0)
        table(
            rows,
            {
                "term": "Term",
                "estimate": "Schätzer",
                "standardError": "Standardfehler",
                "statistic": "t",
                "pValue": "p",
                "confidenceLow": "Untergrenze",
                "confidenceHigh": "Obergrenze",
            },
        )


INCLUSION_LABELS = {
    "includedUnits": "Eingeschlossen",
    "excludedUnits": "Ausgeschlossen",
    "inclusionUnknown": "Einschluss unbekannt",
    "unassignedUnits": "Ohne Gruppe",
    "ambiguousUnits": "Mehrdeutige Gruppe",
}

ENDPOINT_SUMMARY_LABELS = {
    "group": "Gruppe",
    "endpoint": "Endpunkt",
    "numerator": "Positiv",
    "denominator": "Auswertbar",
    "rate": "Anteil",
}

ENDPOINT_LABELS = {
    **ENDPOINT_SUMMARY_LABELS,
    "negative": "Negativ",
    "missing": "Fehlend",
    "ineligible": "Nicht geeignet",
    "eligibilityUnknown": "Eignung unbekannt",
    "conflicting": "Widersprüchlich",
}


def study_diagram(analysis):
    endpoints = pd.DataFrame(analysis["endpoints"]).rename(columns=ENDPOINT_LABELS)
    choices = ["Einschluss und Gruppenzuordnung"]
    if not endpoints.empty:
        choices = [
            "Positive Anteile nach Gruppe",
            "Ergebnisverteilung je Endpunkt",
            *choices,
        ]
    chart = st.selectbox("Diagramm", choices)
    if chart == "Einschluss und Gruppenzuordnung":
        counts = [
            {"Zuordnung": label, "Einheiten": analysis[field]}
            for field, label in INCLUSION_LABELS.items()
        ]
        st.bar_chart(
            pd.DataFrame(counts),
            x="Zuordnung",
            y="Einheiten",
            horizontal=True,
            sort=False,
        )
    elif chart == "Ergebnisverteilung je Endpunkt":
        endpoint = st.selectbox(
            "Endpunkt im Diagramm", endpoints["Endpunkt"].unique().tolist()
        )
        states = [
            "numerator",
            "negative",
            "missing",
            "ineligible",
            "eligibilityUnknown",
            "conflicting",
        ]
        rows = endpoints.loc[endpoints["Endpunkt"] == endpoint].melt(
            id_vars="Gruppe",
            value_vars=[ENDPOINT_LABELS[field] for field in states],
            var_name="Ergebnis",
            value_name="Einheiten",
        )
        st.bar_chart(
            rows,
            x="Gruppe",
            y="Einheiten",
            color="Ergebnis",
            stack=True,
            horizontal=True,
        )
    else:
        st.caption(
            "Anteil positiver unter auswertbaren Einheiten. Grau: kein auswertbarer Befund."
        )
        st.vega_lite_chart(
            endpoints,
            {
                "mark": {"type": "rect", "invalid": None},
                "transform": [
                    {
                        "calculate": "isValid(datum.Anteil) ? format(datum.Anteil, '.1%') : 'Nicht bestimmbar'",
                        "as": "Positiver Anteil",
                    }
                ],
                "encoding": {
                    "x": {"field": "Endpunkt", "type": "nominal"},
                    "y": {"field": "Gruppe", "type": "nominal"},
                    "color": {
                        "condition": {
                            "test": "isValid(datum.Anteil)",
                            "field": "Anteil",
                            "type": "quantitative",
                            "scale": {"domain": [0, 1], "scheme": "blues"},
                            "legend": {"format": ".0%"},
                        },
                        "value": "#a7a7a7",
                    },
                    "tooltip": [
                        {"field": "Gruppe", "type": "nominal"},
                        {"field": "Endpunkt", "type": "nominal"},
                        {"field": "Positiv", "type": "quantitative"},
                        {"field": "Auswertbar", "type": "quantitative"},
                        {"field": "Positiver Anteil", "type": "nominal"},
                    ],
                },
            },
            width="stretch",
        )


STUDY_COVERAGE = {
    "datasetExaminationCount": "Untersuchungen",
    "evaluatedExaminationCount": "Ausgewertet",
    "missingRecordCount": "Ohne validierten Datensatz",
}


def study(report):
    st.title("Deskriptive Studienauswertung")
    metrics(
        report,
        {
            **STUDY_COVERAGE,
            "datasetVideoCount": "Datensatzvideos",
            "missingExaminationVideoCount": "Videos ohne Untersuchung",
            "conflictingPatientVideoCount": "Widersprüchliche Patientenzuordnung",
        },
    )
    for draft in report["skippedAnalyses"]:
        st.text(
            f"{draft['analysisName']} · Entwurf, nicht ausgewertet. "
            + "; ".join(draft["unresolvedRequirements"])
        )
    if not report["analyses"]:
        st.info("Keine auswertbare Analyse vorhanden.")
        return
    analysis = st.selectbox(
        "Analyse",
        report["analyses"],
        format_func=lambda a: f"{a['analysisName']} ({a['module']} {a['version']})",
    )
    metrics(
        analysis,
        {
            "totalUnits": "Einheiten",
            **INCLUSION_LABELS,
            "packageMismatchRecordCount": "Abweichende Paketversion",
        },
    )
    study_diagram(analysis)
    st.subheader("Endpunkte")
    table(
        analysis["endpoints"],
        ENDPOINT_LABELS,
        column_config={"Anteil": st.column_config.NumberColumn(format="percent")},
    )
    if analysis.get("plots"):
        plots(analysis["plots"])
    for name in ("inference", "categorical"):
        for result in analysis.get(name, []):
            estimates(result, name == "categorical")


def main():
    st.set_page_config(page_title="LX-Annotate · Auswertung", layout="wide")
    bridge = component(
        "lx_analytics_result",
        js="""
        export default function({data, setStateValue}) {
            const frame = window.frameElement;
            if (!frame) return;
            const request = () => frame.dispatchEvent(new CustomEvent(
                "lx-analytics-request", {detail: report => setStateValue("result", report)}
            ));
            frame.addEventListener("lx-analytics-update", request);
            if (!data.received) request();
            return () => frame.removeEventListener("lx-analytics-update", request);
        }
    """,
    )
    state = st.session_state.get("analytics_input", {})
    result = bridge(
        key="analytics_input",
        data={"received": bool(state.get("result"))},
        on_result_change=lambda: None,
    ).result
    if result is None:
        st.caption("Warte auf die Auswertung aus LX-Annotate …")
    elif result["view"] == "dashboard":
        dashboard(result["report"])
    elif result["view"] == "study":
        study(result["report"])


if __name__ == "__main__":
    main()
