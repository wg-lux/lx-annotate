import { enterMonitoringRoute } from '@/router/monitoring'
import { useToastStore } from '@/stores/toastStore'
import { createRouter, createWebHistory, type RouterHistory } from 'vue-router'
import { useAnonymizationStore } from '@/stores/anonymizationStore'
import { useAuthKcStore } from '@/stores/auth_kc'
import { useReportingFlowStore } from '@/stores/reportingFlowStore'
import { archivedLegacyRoutes } from '@/router/archivedRoutes'

export function createAppRouter(history: RouterHistory = createWebHistory('/')) {
  const router = createRouter({
    history,
    routes: [
      {
        path: '/reporting',
        component: () => import('@/views/reporting/ReportingShell.vue'),
        meta: {
          description: 'Page-based reporting workflow (new scaffold).'
        },
        children: [
          {
            path: '',
            name: 'Reporting Arbeitsliste',
            component: () => import('@/views/reporting/ReportingWorklistPage.vue')
          },
          {
            // Template authoring is not part of a patient's report; it has its own page.
            path: 'template-builder',
            redirect: '/berichtsvorlagen'
          },
          {
            path: 'case-resolution',
            name: 'Reporting Fallauflösung',
            component: () => import('@/views/reporting/CaseResolutionPage.vue')
          },
          {
            path: 'case-setup',
            name: 'Reporting Fall-Setup',
            component: () => import('@/views/reporting/CaseSetupPage.vue')
          },
          {
            path: 'medication',
            name: 'Reporting Medikation und Labor',
            component: () => import('@/views/reporting/CaseMedicationPage.vue')
          },
          {
            path: 'examination-records',
            name: 'Reporting Untersuchungsfassungen',
            component: () => import('@/views/reporting/CaseExaminationRecordsPage.vue')
          },
          {
            path: ':patient_examination_id/template-requirements',
            name: 'Reporting Template und Anforderungssets',
            redirect: (to) => {
              const patientExaminationId = to.params.patient_examination_id
              if (typeof patientExaminationId !== 'string' || !patientExaminationId.trim()) {
                return '/reporting'
              }
              return `/reporting/${patientExaminationId}/findings`
            }
          },
          {
            // Guided report builder: one page with stages for a single patient examination.
            path: ':patient_examination_id',
            component: () => import('@/views/reporting/ReportBuilderPage.vue'),
            children: [
              {
                path: '',
                redirect: (to) => `/reporting/${String(to.params.patient_examination_id)}/findings`
              },
              {
                path: 'findings',
                name: 'Reporting Befunderfassung',
                component: () => import('@/views/reporting/FindingsCapturePage.vue')
              },
              {
                path: 'report-editor',
                name: 'Reporting Berichtseditor',
                component: () => import('@/views/reporting/ReportEditorPage.vue')
              },
              {
                path: 'frame-selector',
                name: 'Reporting Segment-Frame-Auswahl',
                component: () => import('@/views/reporting/FrameSelectorPage.vue')
              },
              {
                path: 'report-export',
                name: 'Reporting Report Export',
                component: () => import('@/views/reporting/ReportExportPage.vue')
              },
              {
                path: 'finalized',
                name: 'Reporting Finalisierung und Artefakte',
                component: () => import('@/views/reporting/FinalizedResultPage.vue')
              }
            ]
          }
        ]
      },
      {
        path: '/berichtsvorlagen',
        name: 'Berichtsvorlagen',
        component: () => import('@/views/reporting/ReportTemplateAuthoringPage.vue'),
        meta: {
          description: 'Berichtsvorlagen unabhängig von einem Patientenfall erstellen und pflegen.'
        }
      },
      {
        path: '/berichtsverwaltung',
        name: 'Berichtsverwaltung',
        component: () => import('@/views/reporting/ReportingAdminPage.vue'),
        meta: { description: 'Terminologie und Berichte importieren und Befund-Tags pflegen.' }
      },
      {
        path: '/studies/migration',
        name: 'Studienmigration',
        component: () => import('@/views/studies/StudyVocabularyMigrationPage.vue'),
        meta: {
          description: 'Änderungen an Auswahllisten und Terminologie prüfen und betroffene Einträge nachbearbeiten.'
        }
      },
      {
        path: '/studies',
        name: 'Registerstudien',
        component: () => import('@/views/studies/StudyCohortPage.vue'),
        meta: {
          description: 'Hypothesen formulieren und gruppierte Registerstudien-Kohorten filtern.'
        }
      },
      {
        path: '/annotationen',
        name: 'Annotationen',
        component: () => import('@/views/AnnotationDashboard.vue'),
        meta: {
          description: 'Hier können Sie alle Ihre Annotationen einsehen und verwalten.'
        }
      },
      {
        path: '/video-untersuchung',
        name: 'Video-Untersuchung',
        component: () => import('@/views/VideoExamination.vue'),
        meta: {
          description: 'Annotieren Sie Untersuchungen während der Videobetrachtung.'
        }
      },
      {
        path: '/frame-annotation',
        name: 'Frame Annotation',
        component: () => import('@/views/FrameAnnotation.vue'),
        meta: {
          description: 'Annotieren Sie zufällige Frames direkt in der Anwendung.'
        }
      },
      {
        path: '/model-training',
        name: 'Modelltraining',
        component: () => import('@/views/ModelTrainingPage.vue'),
        meta: {
          description: 'Starten Sie Trainingsläufe für Image-Multilabel-Modelle.'
        }
      },
      {
        path: '/ai-dataset-buckets',
        name: 'KI-Datensatz-Buckets',
        component: () => import('@/views/AiDatasetBucketsPage.vue'),
        meta: {
          description: 'Aktuelle Frame-Bucket-Verteilung der KI-Datensätze prüfen.'
        }
      },
      {
        path: '/ai-dataset-settings',
        name: 'KI-Datensatz-Einstellungen',
        component: () => import('@/views/AiDatasetSettingsPage.vue'),
        meta: {
          description: 'Training-Manifest-Konfiguration für KI-Datensätze verwalten.'
        }
      },
      {
        path: '/',
        name: 'Dashboard',
        component: () => import('@/views/Dashboard.vue'),
        meta: {
          description: 'Hier finden Sie alle wichtigen Informationen zu Ihren Annotationen.'
        }
      },
      {
        path: '/uebersicht',
        name: 'Übersicht',
        component: () => import('@/views/PageOverview.vue'),
        meta: {
          description: 'Hier finden Sie eine Übersicht über Ihre Annotationen und deren Status.'
        }
      },
      {
        path: '/documentation',
        name: 'Dokumentation',
        component: () => import('@/views/Documentation.vue'),
        meta: {
          description: 'Sphinx-Dokumentation innerhalb der Anwendung.'
        }
      },
      {
        path: '/einstellungen',
        name: 'Einstellungen',
        component: () => import('@/views/ApplicationSettingsPage.vue'),
        meta: {
          description: 'Standardwerte für Zentrum, Prozessor und Berichtsvorlagen verwalten.'
        }
      },
      {
        path: '/paketkanaele',
        name: 'Externe Paketkanäle',
        component: () => import('@/views/PackageChannelsPage.vue'),
        meta: {
          description:
            'Externe Paketkanäle konfigurieren und installierte Paketversionen verwenden.'
        }
      },
      {
        path: '/administration/monitoring',
        name: 'Runtime Monitoring',
        component: () => import('@/views/MonitoringPage.vue'),
        beforeEnter: enterMonitoringRoute,
        meta: { description: 'Administrator-only runtime health snapshot.' }
      },
      {
        path: '/administration',
        name: 'Administration',
        component: () => import('@/views/AdministrationPage.vue'),
        meta: {
          description: 'Hub-Transfer überwachen und lokale Center-Zugriffe verwalten.'
        }
      },
      {
        path: '/untersuchung',
        name: 'Untersuchung',
        redirect: '/reporting',
        meta: {
          description: 'Legacy route redirected to the centralized reporting setup.'
        }
      },
      {
        path: '/import',
        name: 'Import',
        component: () => import('@/views/ImportPage.vue'),
        meta: {
          description: 'Medienordner, LX-Studienexporte und Excel- oder CSV-Tabellen importieren.'
        }
      },
      {
        path: '/scientific-exports',
        name: 'Wissenschaftliche Exporte',
        component: () => import('@/views/ScientificExports.vue'),
        meta: { description: 'Lokale Tabellen auswerten und wissenschaftliche Diagramme exportieren.' }
      },
      {
        path: '/export',
        name: 'Export',
        component: () => import('@/views/Export.vue'),
        meta: {
          description: 'Hier können Sie Annotationen exportieren.'
        }
      },
      {
        path: '/hub-export',
        name: 'Hub Export',
        component: () => import('@/views/HubExport.vue'),
        meta: {
          description: 'Anonymisierte Ressourcen für den Transfer zum Hub markieren.'
        }
      },
      {
        path: '/patienten',
        name: 'Patienten',
        component: () => import('@/views/PatientOverview.vue'),
        meta: {
          description: 'Hier können Sie alle Patienten einsehen und verwalten.',
          cap: 'page.patients.view' // <-- add: capability tag for UI checks
          //hardProtect: true       // only add on routes you want to STRONGLY block
        }
      },
      {
        path: '/patienten/:patientId(\\d+)/dokumente',
        name: 'Patientendokumente',
        component: () => import('@/views/PatientDocumentsPage.vue'),
        props: (route) => ({ patientId: Number(route.params.patientId) }),
        meta: {
          description: 'Alle Dokumente eines Patienten.',
          cap: 'page.patients.view'
        }
      },
      {
        path: '/patienten/:patientId(\\d+)/medikation',
        name: 'Patientenmedikation',
        component: () => import('@/views/PatientMedicationPage.vue'),
        props: (route) => ({ patientId: Number(route.params.patientId) }),
        meta: {
          description: 'Fallbezogene Medikationsübersicht eines Patienten.',
          cap: 'page.patients.view'
        }
      },
      {
        path: '/chat',
        name: 'KI-Chat',
        component: () => import('@/views/ModelChatPage.vue'),
        meta: { description: 'Allgemeiner Chat mit lokalen Ollama-Modellen ohne Speicherung.' }
      },
      {
        path: '/speicher',
        name: 'Speicherüberwachungszentrum',
        component: () => import('@/views/StorageMonitor.vue'),
        meta: { description: 'Lokales Medien- und Dateiinventar' }
      },
      {
        path: '/anonymisierung/uebersicht',
        name: 'Anonymisierung Übersicht',
        component: () => import('@/views/AnonymizationOverview.vue'),
        meta: {
          description: 'Übersicht aller hochgeladenen Dateien und deren Anonymisierungsstatus.',
          cap: 'page.anonymization.overview'
          //hardProtect: true, //  optional: block route if user lacks permission
        }
      },
      {
        path: '/anonymisierung/metriken',
        name: 'Anonymisierung Metriken',
        component: () => import('@/views/AnonymizationMetrics.vue'),
        meta: {
          description: 'Aggregierte Workflow- und Qualitätsmetriken der Anonymisierung.',
          cap: 'page.anonymization.metrics'
        }
      },
      {
        path: '/anonymisierung/evaluation',
        name: 'Anonymisierung Evaluation',
        component: () => import('@/views/AnonymizationEvaluation.vue'),
        meta: {
          description: 'Aus lx-anonymizer extrahierte SensitiveMeta-Daten für Videos und PDFs.'
        }
      },
      {
        path: '/anonymisierung/validierung',
        name: 'AnonymisierungValidierung',
        component: () => import('@/components/Anonymizer/AnonymizationValidationComponent.vue'),
        props: (route) => ({
          fileId: Number(route.query.fileId),
          mediaType: route.query.mediaType as string
        }),
        meta: {
          description: 'Validierung anonymisierter Dateien.'
        }
      },
      {
        path: '/anonymisierung/korrektur/:fileId(\\d+)',
        name: 'Anonymisierung Korrektur',
        component: () => import('@/components/Anonymizer/AnonymizationCorrectionComponent.vue'),
        props: (route) => ({
          fileId: Number(route.params.fileId),
          mediaType: route.query.mediaType as string
        })
      },
      {
        path: '/report-generator',
        name: 'Report Generator',
        redirect: '/reporting',
        meta: {
          description: 'Legacy route redirected to the centralized reporting setup.'
        }
      },
      {
        path: '/profile',
        name: 'Profile',
        component: () => import('@/views/Profile.vue'),
        meta: {
          description: 'User profile settings.'
        }
      },
      {
        path: '/about-us',
        name: 'About Us',
        component: () => import('@/views/AboutUs.vue'),
        meta: {
          description: 'About the project.'
        }
      },
      ...archivedLegacyRoutes,
      // Catch-all redirect to Dashboard for any unmatched route
      {
        path: '/:catchAll(.*)',
        redirect: '/'
      }
    ],
    scrollBehavior(to) {
      if (to.name === 'Einstellungen' && to.hash === '#terminologie') {
        return { el: to.hash }
      }
      if (to.name === 'Externe Paketkanäle' && to.hash === '#study-package-rollout') {
        return { el: to.hash }
      }
    }
  })

  // 🔐 Global auth guard: require Keycloak login + endoregdb_user for ALL routes
  router.beforeEach(async (to, _from, next) => {
    const auth = useAuthKcStore()

    // Resolve authentication before mounting any route or starting its requests.
    try {
      await auth.loadBootstrap()
    } catch {
      useToastStore().error({
        text: 'Die Anmeldung konnte nicht geprüft werden. Bitte laden Sie die Seite erneut.'
      })
      next(false)
      return
    }

    // Not logged in → go to Keycloak login, not /login
    if (!auth.isAuthenticated) {
      // optional: remember target path
      auth.login()
      next(false)
      return
    }

    // Logged in but missing global role → you can later refine this
    // Logged in but missing global role → block navigation cleanly
    //if (!auth.roles.includes('endoregdb_user')) {
    // OPTIONAL: show a toast (if you like)
    // const toast = useToastStore()
    // toast.error({ text: 'Sie haben keinen Zugriff auf diese Anwendung. Bitte wenden Sie sich an den Administrator.' })

    // Cancel navigation, stay on current page (no infinite redirect)
    //return next(false)
    // }

    if (!auth.roles.includes('endoregdb_user')) {
      const toast = useToastStore()

      toast.error({
        text: 'You are not authorized to access this system.'
      })

      // Force logout and redirect to Keycloak login
      auth.logout() // <-- ENSURE this calls keycloak.logout()
      auth.login() // <-- send to Keycloak login, not internal route

      next(false)
      return
    }

    // OK → continue to route
    next()
  })

  router.beforeEach((_to, _from, next) => {
    const store = useAnonymizationStore()
    store.stopAllPolling()
    next()
  })

  // 2) capability-aware guard (ONLY hard-block when meta.hardProtect === true)
  router.beforeEach((to, _from, next) => {
    const meta = to.meta
    const capability = meta.cap as string | undefined
    const hardProtect = !!meta.hardProtect // default false

    // No cap → no guard behaviour
    if (!capability) {
      next()
      return
    }

    const auth = useAuthKcStore()

    // If bootstrap not loaded yet, don't block navigation.
    // AuthCheck component will decide if user sees app or login.
    if (!auth.loaded) {
      next()
      return
    }

    // If route is NOT hard-protected → ALWAYS allow navigation
    // You can still use `v-can` inside the components to hide buttons, etc.
    if (!hardProtect) {
      next()
      return
    }

    // Only for hard-protected routes:
    if (auth.can(capability, 'GET')) {
      next()
      return
    }

    // User is logged in but missing capability → redirect away
    next({ path: '/', query: { denied: '1', from: to.path } })
  })

  router.beforeEach((to, _from, next) => {
    if (!to.path.startsWith('/reporting/')) {
      next()
      return
    }
    const peParam = to.params.patient_examination_id
    if (peParam === ':patient_examination_id') {
      next('/reporting')
      return
    }
    next()
  })

  function reportingPatientExaminationId(route: {
    path: string
    params: Record<string, unknown>
  }): string | null {
    if (!route.path.startsWith('/reporting/')) {
      return null
    }
    const examinationParam = route.params.patient_examination_id
    if (typeof examinationParam === 'string' && examinationParam.trim()) {
      return examinationParam
    }
    if (typeof examinationParam === 'number' && Number.isFinite(examinationParam)) {
      return String(examinationParam)
    }
    return null
  }

  router.beforeEach(async (to, from, next) => {
    const flow = useReportingFlowStore()
    const fromIsReporting = from.matched.some((record) => record.path === '/reporting')
    if (!fromIsReporting) {
      next()
      return
    }
    if (flow.savingFinalReport) {
      next()
      return
    }

    const fromPeId = reportingPatientExaminationId(from)
    const toPeId = reportingPatientExaminationId(to)
    const stayingWithinSameReportingDraft = !!fromPeId && !!toPeId && fromPeId === toPeId

    if (stayingWithinSameReportingDraft) {
      next()
      return
    }

    if (!flow.hasUnpersistedDraftChanges) {
      next()
      return
    }

    try {
      await flow.flushDraftAutosave()
      next()
    } catch {
      const toast = useToastStore()
      toast.error({
        text: 'Der Reporting-Entwurf konnte vor dem Verlassen nicht gespeichert werden.'
      })
      next(false)
    }
  })

  return router
}

const router = createAppRouter()

export default router
