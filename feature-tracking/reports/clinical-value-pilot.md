# Does LX earn its place in an endoscopy research unit?

**Decision brief and proposed six-month protocol · 18 December 2026**

Fund a bounded feasibility study first. Defer routine rollout. The most credible saving is avoiding repeated case matching, transcription and reconciliation. The largest threat to that saving is the time to check an entire recording for identifiers, resolve discrepancies and keep a recoverable service running. No comparative hospital outcome was established in this review.

**First decision for the investigator** — Will anyone use the video? For a question answered from signed reports alone, start with report abstraction. Pay for video processing only if an approved study needs verifiable footage. A useful first question is “For how many examinations with a documented polyp can an independent reviewer locate corresponding footage?” This tests evidence retrieval. It cannot establish lesion detection sensitivity or diagnosis.

## Minimal product and accountability

Proposed scope is one hospital, one colonoscopy service, one supported recorder profile, one signed PDF layout, one study dictionary and one local analysis destination. Confirm these choices with the site. Keep routine documentation in the clinical system. No care decisions or write-back.

| Perspective | Decision and responsibility | What could prevent adoption |
|---|---|---|
| Hospital | Executive budget holder for clinical research decides continuation with the department head. Require annual cost per usable case and sustainable staffing. | Savings accrue to research while clinical staff or IT absorb unpaid work. |
| Research team | A trained study coordinator is the primary operator. The principal investigator owns definitions, eligibility and dataset lock. | Re-keying after export, undocumented missing cases or an irreproducible cohort. |
| Endoscopy | Service lead protects room turnover. Endoscopist resolves uncertain links and clinical interpretations. | Extra capture steps, delayed sign-off or a growing review queue. |
| Data protection | Controller records the purpose and release decision with DPO advice. A designated privacy reviewer can hold cases. | Unchecked channels, linkable exports, unclear withdrawal or retention. |
| IT | Named service owner accepts support, capacity, recovery and upgrade obligations. | Specialist-only repairs, inaccessible keys, resource contention or no funded on-call cover. |

### One examination through the proposed workflow

1. Reconcile the authorized procedure register with completed recordings and final reports. Assign a study examination key. Track late, duplicate, incomplete and amended inputs. Keep the identity crosswalk separately restricted. A person checks the encounter against authoritative source evidence. Hold ambiguous same-day procedures. Never infer identity from a hash, name or timestamp alone.
2. In protected local storage, verify readability, duration, page coverage and pairing. Review every processed frame sequence including transitions and in-image labels, all PDF pixels, text layers, extracted text and metadata. Account for audio and other streams or quarantine. Correct and repeat review against the exact generation. Privacy approval is separate from segment annotation and clinical review.
3. Apply frozen study rules to reviewed text. A coordinator checks suggestions **and omissions** against the signed report. Record documented presence, explicit absence, uncertainty or no mention separately. For a documented positive, locate one corroborating time interval or record why none could be verified. An endoscopist adjudicates conflicts. Preserve the original report assertion even when footage disagrees.
4. Freeze one row per eligible, approved examination with study key, procedure type, report assertion, documented location where applicable, footage status and authorized local evidence reference. Keep source versions, page and time offsets, vocabulary/rule versions, reviewer decisions, corrections and export digest in a restricted ledger. No free text, raw media, direct identifiers or crosswalk in the analysis file.
5. The analyst loads the reviewed snapshot into the approved local analysis tool. Reconcile exact keys, counts, values, missingness codes and version against the ledger. Repeat independently from frozen inputs. Sign the release receipt. Invalidate affected rows and derived copies on amendment or withdrawal and reissue under a new version.

**Done** means the analyst can reproduce the cohort count and an authorized reviewer can trace each assertion to evidence. Keep held cases in the screening log. A documented unknown can be a valid observation, but cannot count as a known value or verified footage. A separate restricted study log can carry fields absent from LX during feasibility. Count every manual join and stop if provenance cannot be preserved.

## What the repository supports

Source review in the shared checkout, Git HEAD `2dae853295d3`. Tracker entries describe prior checks on potentially different versions. No clinical records, live installation, user interviews or new clinical benchmarks were used.

| Evidence | Demonstrated or recorded locally | Still to prove |
|---|---|---|
| [Watcher](../../docs/guides/watcher-scans.md) and [handoff](../../lx_annotate/file_watcher.py) | Discovery and submission exist. EndoReg owns settling, claims and deduplication. | Recorder-to-register coverage, delayed retries, correct pairing and sustained throughput. |
| [De-identification tests](../../tests/system/test_deidentification.py) and [findings](../../docs/guides/deidentification.md) | A synthetic marker inside the Olympus image window survived both tested transforms. [Correction controls](../AnonymizationCorrectionWorkflow.yml) have focused test evidence. | Reliable local review and containment across layouts and all channels. A clean margin is insufficient. |
| [Study extraction](../StudyReportTextExtraction.yml) and [review UI](../../frontend/src/components/StudyTextExtraction.vue) | Versioned study rules, evidence suggestions and explicit approval with provenance have regression evidence. | Installed dependencies and migrations, clinician-approved rules, browser acceptance with the intended language model, clinical accuracy and missed findings. |
| [Cohort workbook](../PseudonymousStudyExcelExport.yml) | Exact reviewed examination selection and pseudonymous XLSX have test evidence. | Live browser and proxy, study-specific authorization, proposed field coverage and lossless analyst import. Patient-read permission alone cannot authorize a study. |
| [Import incident](gc-10-import-io-diagnostics.yml) and [recovery tracker](../SecureBackupRecovery.yml) | One site recorded an unusable overview under import load. Clean-host recovery is marked blocked, including master-key recovery and media backup. | Frequency, local capacity and complete timed recovery. Service restart alone provides no recovery estimate. |

The [prior manuscript assessment](../../docs/publications/clinical-data-workflow-evaluation.yml) documents limits on clinical claims. The [publication tracker](../ClinicalPublicationReadiness.yml) also flags identity collisions. No evidence here establishes institutional approval, savings or readiness to share data.

## Institutional pilot

### Before enrollment

- **Weeks 1–4, observe and decide.** Map a routine shift and a backlog session with each role. The working baseline hypothesis is that staff obtain recorder files and signed reports separately, match cases, protect identifiers, abstract to a spreadsheet or registry, ask a clinician about ambiguity and reconcile for analysis. Verify actual systems, automation, handoffs, omissions, active time and waiting. If video review is currently skipped, price that added work separately. If no comparable dataset is produced today, report incremental cost and new yield without claiming time saved.
- **Weeks 5–8, isolated rehearsal.** IT records versions, configuration, staff hours, storage growth, queue age and impact on the clinical network at expected peak and catch-up load. Test late reports, duplicate delivery, interrupted files, two encounters, unexpected layouts, transient identifiers, negation, unauthorized reads, missing keys and corrections. Require either verified output or explicit containment for each challenge. Repeat the known surviving-marker case through independent review. Demonstrate protected intake, encrypted storage, scoped accounts, audited access, restricted network paths, capacity alerts and a supported manual downtime procedure.
- Restore synthetic database, media, identity continuity, keys and audit history to a clean isolated host. Independently retrieve and decrypt a known case, verify links and access denials, reconcile queued work and measure data loss. IT must meet pre-agreed recovery time and recovery point limits. Require a second operator to repeat from the runbook. No patient-data phase while restore, privacy containment, approved access or institutional permissions remain unresolved.

### Specialist decisions to document

Assume a German hospital for planning. Obtain site-specific decisions before observing identifiable work or processing records.

- Controller, DPO and counsel should document who controls processing, the Article 6 basis and Article 9 condition, applicable hospital and state law, secondary use, transparency, consent or alternatives, DPIA assessment, safeguards, processor access, retention, rights and backup deletion. Treat pseudonymous outputs as personal data. See [GDPR, especially Articles 5, 6, 9, 25, 32, 35 and 89](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng/).
- Ask the ethics committee to determine review requirements, eligibility, withdrawal and management of incidental findings. Agree with staff representatives how time observation avoids individual performance surveillance. Obtain written authorization for the exact data flow and recipients.
- Ask regulatory specialists to evaluate intended purpose, actual use, software qualification and classification, applicable AI roles and obligations before any change toward clinical advice. Do not assume a research exemption. See [MDCG 2019-11 Rev. 1](https://health.ec.europa.eu/document/download/b45335c5-1679-4c71-a91c-fc7a4d37f12b_en) and the [EU AI Act](https://eur-lex.europa.eu/eli/reg/2024/1689).

### Months 3–5, prospective shadow comparison if cleared

Enroll consecutive eligible procedures from the independent register over a prespecified interval. Define exclusions before intake by authorized purpose, procedure and intended device profile. Log exclusions and reasons. Retain every eligible failure, missing report, late arrival and withdrawal in permitted aggregate flow counts. Never select only successful imports. Protect routine care from delays.

Compare the same examinations under usual practice and LX with identical output and privacy requirements for the matched task. Record any extra work over actual practice. Use different trained operators blinded to each other's results, randomize assignment within device and shift blocks and rotate operators across methods on different cases. Separate training cases and freeze rules before evaluation. Record the report-only checkpoint before video work in each arm. Measure added minutes per additional independently locatable evidence link. If the study needs only text, stop there.

Reconcile queues daily. Pause affected processing and release on a wrong link, residual identifier after approval, unauthorized access, missing audit evidence, integrity failure or disruption of care. Restrict affected generations and downstream copies, preserve non-sensitive diagnostics, notify the institutional incident lead and DPO, and assess notification duties. Resume only after documented impact review, correction, regression replay and owner authorization. Separate results by changed version.

## Scientific evaluation plan

**Primary endpoint** — total active staff minutes per independently accepted examination in each arm, including effort on failures. Compare the difference (usual minus LX) alongside accepted yield per eligible examination. Zero accepted cases means failure with undefined unit cost. Count routine second checks in both arms. Cost research-only reference review separately. Record elapsed time from procedure end to analyst acceptance separately from labor.

### Measurement dictionary

“Bench” means measurable with controlled inputs now, subject to a compatible installation. “Drill” needs an isolated site exercise. “Field” requires prospective observation for a routine-use estimate. These are collection methods, not reported results.

| Outcome | Measure and source | Evidence needed |
|---|---|---|
| Operator time | Observer records start, pause and stop by role and step from capture through reconciliation. Sum person-minutes per eligible exam and per accepted exam. Allocate batch work once. Report median and 90th percentile per case plus totals. | Field. Job timestamps measure waiting and processing, not attention. |
| Import success | Correct, readable, unique paired exams by agreed cutoff divided by all expected eligible exams. Reconcile register and intake log. Split source availability from success given both files, first pass from eventual success, and count wrong links separately. | Bench for known inputs, field for capture losses and retries. |
| Anonymization accuracy | Against independent marked originals, measure identifier instances removed over all instances, exams with any residual over reviewed exams, and loss of clinically useful content. Separate automatic and approved outputs by channel and device. Count unreviewable exams separately as holds. | Bench for seeded challenges, field for unseen identifiers and clinical information loss. |
| Extraction accuracy | Score unedited suggestions and final rows separately against adjudicated values. Give per-field sensitivity, precision, specificity for binary fields and exact categorical agreement. Count missing suggestions and spurious positives. | Bench for rule behavior, field for clinical language and prevalence. |
| Verification burden | Review minutes by role, edits and repeat reviews per eligible exam, share requiring clinician escalation, and queue age. Compare time spent finding omissions with confirming suggestions. | Field with observation and decision log. |
| Completeness | Accepted exams over eligible exams, known applicable required values over all applicable slots, and verified footage links over report-positive exams. Report missing, unknown, inapplicable and excluded counts separately. | Bench for schema, field for selection bias and yield. |
| Interoperability | Compare imported versus frozen keys, row counts, codes, types, nulls and evidence references. Report exact rows over expected rows, extras, duplicates and manual remaps. | Bench round trip and drill with actual analyst software. No general EHR compatibility claim. |
| Deployment effort | Log person-hours by role, calendar days from request to acceptance, privileged steps, training and upgrade effort separately. | Drill on clean host, field for institutional lead time and maintenance. |
| Recovery time | Time from injected outage to verified usable service including queue reconciliation. Record lost committed work and last recoverable timestamp. | Drill by failure scenario. Report real incidents separately if observed. |
| Developer intervention | Distinct incidents requiring developer access, code, database repair or undocumented guidance per 100 eligible exams and per site-month, with person-hours and repeat causes from tickets. | Drill for independent operation, field for frequency. |

Use approved study keys, role, stage, timestamps, version, outcome and reason codes in a protected observation log. Keep source material out of telemetry. Reconcile observer sheets, ledger, register and tickets weekly. Record unavailable measurements explicitly.

### Reference standard and analysis

- Two independent qualified reviewers, blinded to method and suggestions, label the source report and verify encounter and footage links. Two privacy reviewers independently inspect source and processed channels across the full sequence. Resolve disagreements with a third qualified adjudicator. Report raw agreement and kappa for categorical judgments where estimable. Report truth is what was documented. Clinical disease status would require a separate reference.
- Before enrollment, the sponsor sets minimum worthwhile minutes saved, acceptable yield and accuracy margins, maximum residual risk, queue deadline, IT budget, support ceiling and recovery objectives. Derive time savings needed from the cost model below. Register the protocol, analysis script, dictionary, cutoffs and stop rules before viewing comparative outcomes.
- Use an excluded run-in to estimate paired variability, failure rates, repeat-patient clustering and positive counts. Simulate paired cohorts at the planned mix to size for a confidence interval narrow enough to decide the time margin and each critical field's precision. Use the largest requirement. For zero leaks in n independent reviewed exams the one-sided 95% upper bound is 1 − 0.05^(1/n). Frames are correlated. Never use frame count as n. If the required sample is infeasible, report feasibility only.
- Report paired differences with 95% intervals by resampling patients with both arms intact, recomputing ratios each time. Examine operator, shift, video duration, layout, scan quality and learning effects. Report denominators and sparse strata. Analyze all eligible cases, then matched completions and plausible missing-time bounds. Keep enriched challenge cases separate from consecutive prevalence estimates. Replicate at a second site before generalizing.

## Month 6 decision and prioritized backlog

Calculate annual cost for each pathway as annualized setup plus recurring infrastructure, storage, backup, licensing, training and support plus eligible volume times variable cost per eligible exam. Use local loaded wages by role and avoid double counting support. Divide by annual accepted cases. At equivalent yield, break-even eligible volume equals incremental annual fixed cost divided by variable saving per eligible case when both are positive. If savings are nonpositive and fixed cost increases, volume cannot rescue the case. Vary volume, review speed, storage retention and developer hours. Distinguish released staff capacity from cash savings.

**Continue locally** only if all safety gates pass, the lower confidence bound on time saved exceeds the agreed minimum, yield and accuracy meet prespecified margins, privacy evidence meets the risk bound, and IT can operate within budget without routine developer rescue. Require a separately justified cost per verified video link. **Narrow** to report-only if it passes and video adds insufficient value. **Repeat** only for a specified remediable gap or imprecise estimate. **Stop** if safety fails, routine operations depend on developers or even optimistic savings cannot cover costs. A new research capability without savings requires an explicit separate funding decision.

| Order | Owner and deliverable | Acceptance evidence |
|---|---|---|
| P0.1 | Investigator and coordinator confirm demand, baseline, dictionary, comparator and thresholds. | Analyst reproduces the intended count from an agreed example. Sponsor signs decision criteria. |
| P0.2 | Privacy lead and IT close containment and recovery gaps. | Permissions documented, marker challenge contained, unauthorized paths denied, timed clean-host restore and load drill passed. |
| P0.3 | Coordinator and integration team reconcile source register through review. | Every expected exam has one disposition. Ambiguous, late, duplicate and amended cases survive replay without silent loss. |
| P1.1 | Clinical lead validates one rule set and exception workflow. | Target packages and browser verified. Reviewer can add missed findings, reject suggestions and trace every correction. |
| P1.2 | Data manager validates one local export and withdrawal. | Exact round trip, independent evidence retrieval and superseded-copy reconciliation demonstrated. |
| P1.3 | IT and study statistician run shadow comparison and cost review. | Denominators, intervals, support tickets and decision recorded. |
| P2 | Fix the largest observed avoidable time cost. | Repeat matched measurement with unchanged safety and quality gates before expanding. |

**Do not build in the next six months** — autonomous reporting or sign-off, new detection models or active learning, exhaustive frame annotation, broad terminology expansion, new recorder families, generic bidirectional EHR interfaces, cross-center matching, hub scaling, public datasets, new cryptographic infrastructure or analytics dashboards. Reopen an item only against a measured bottleneck or mandatory safety need. Preserve existing encryption, access controls, audit and recovery work throughout.
